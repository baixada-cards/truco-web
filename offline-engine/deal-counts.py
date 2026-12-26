"""Export public aggregate equity counts from a trusted, pinned Vega release."""
import argparse
import collections
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

PHYSICAL = 65_252_460
HERE = Path(__file__).resolve().parent


def compile_counter(g, solver, work):
    # Reuse the release's traversal, realization plans, closing offers and prices.
    # Keep the extra world boundaries in memory only.
    batch = g.HERE / 'batch.cpp'
    g.require(g.digest(batch) == '1fff953db04ae9db435ebb7ab31acc0c61ad847ab99e4216fa15f39ae8c217f7',
              'review the evaluator before changing the histogram exporter')
    g.compile_batch(solver, work)
    tree = work / 'tree.inc'
    tree.write_text(tree.read_text().replace(
        'struct Export {', 'vector<size_t> dealEnds; void mark(); struct Export {'
    ).replace('weight=d.weight;play({}, {}, 1);', 'weight=d.weight;play({}, {}, 1);mark();'))
    source = batch.read_text().replace(
        'void solve(Export& tree) {',
        (HERE / 'deal-counts.inc').read_text() + '\n    void solve(Export& tree) {'
    ).replace('e.solve(tree); e.pages(tree,dir);', 'e.rank(tree);').replace(
        'int main(int argc',
        'namespace {void mark(){dealEnds.push_back(graph.edges.size());}}\nint main(int argc'
    )
    (work / 'rank.cpp').write_text(source)
    subprocess.run(['c++', '-std=c++17', '-O3', '-ffp-contract=off', '-o', work / 'rank',
                    work / 'rank.cpp', '-lz'], check=True)


def ordinary(g, work, group, archives, catalog):
    # Each group has the same turn-up and legal menu layout. Verify the latter
    # against the receipts for every score before reusing any sequence IDs.
    first = group[0]
    receipt, _ = g.report(first)
    command = [work / 'rank', work, str(first.tc), str(receipt['records']), *map(str, first.prices)]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stdin=subprocess.PIPE, text=True) as proc:
        g.require(list(map(int, proc.stdout.readline().split())) ==
                  [receipt['records'], receipt['exposed']], 'topology mismatch')
        g.check_files(work, receipt, ['keys', 'layout', 'exposed'])
        for piece in group:
            score = g.rc.label(piece.score)
            key = f'{score}-{piece.tc}'
            pin = json.loads((g.CACHE / (key + '.pin')).read_bytes())
            review, _ = g.report(piece)
            g.require(all(review['hashes'][k] == receipt['hashes'][k]
                          for k in receipt['hashes'] if k.endswith(('.keys', '.layout', '.exposed'))),
                      'incompatible graph')
            with zipfile.ZipFile(archives[piece.score]) as z:
                raw = z.read(f'{score}/class-{piece.tc}.bin')
            g.require(len(raw) == piece.size and g.sha(raw) == piece.digest == pin['source'] ==
                      catalog['ordinary'][key]['source'], 'mixed releases')
            (work / 'raw').write_bytes(raw)
            print('load', *piece.prices, file=proc.stdin, flush=True)
            mean, *values = proc.stdout.readline().split()
            g.check_files(work, review, ['adjusted'])
            g.require(abs(float(mean) - pin['roots'][0]) < 1e-9, 'equity mismatch ' + key)
            yield piece.score, piece.tc, list(map(int, values))


def eleven(g, catalog):
    from band_eleven import M, load_claims, continuations
    from local_upper_strategy import ElevenPolicy
    from client_eleven import class_keys
    from iron_eleven import HANDS, physical_pairs, win_masks, mask_masses

    masks, claims = win_masks(), load_claims()
    entry = dict(path=g.rc.DEFAULT_OUTPUT, sha256=g.digest(g.rc.DEFAULT_OUTPUT))
    g.require(entry['sha256'] == catalog['eleven']['source'], 'incompatible eleven policy')
    means = collections.defaultdict(float)
    for tc in range(9):
        pairs = list(physical_pairs(tc))
        for k, role, turnup in class_keys():
            if turnup != tc:
                continue
            score = (k, 11) if role == 'reply' else (11, k)
            policy = ElevenPolicy(entry, score, tc)
            gate, w = policy.gate, policy.witness
            x, y = (w.lead_den, w.reply_den) if gate is None else (w.x, w.y)
            fold, lose = continuations(claims, k, role) if gate is not None else (0, 0)
            right = tuple(tuple(mask_masses(row) for row in block) for block in w.reply)
            hist = [0] * 1001
            for h, r, weight in pairs:
                # Opening and reply masses already include the gate's acceptance.
                won = sum(lm * right[a][r][masks[h][3*r+i]]
                          for i, (a, lm) in enumerate(zip(HANDS[h], w.lead[h])) if lm)
                if gate == 0:
                    n = w.fold[h]*y*fold + (x-w.fold[h])*y*lose + (M-lose)*won
                elif gate == 1:
                    n = w.fold[r]*x*(M-fold) + (M-lose)*won
                else:
                    n = won*M
                v = n/(x*y*M)
                g.require(0 <= v <= 1, 'invalid equity')
                means[k, role] += weight*v*(2 if tc == 8 else 1)
                hist[int(v*1000+.5)] += weight
            yield score, tc, hist
    for (k, role), total in means.items():
        expected = 1-claims[k][1]/M if role == 'reply' else claims[k][0]/M
        g.require(abs(expected-total/(10*PHYSICAL)) < 1e-8, 'eleven equity mismatch')


def combine(g, rows, seen, score, tc, hist):
    g.require((score, tc) not in seen and len(hist) == 1001 and sum(hist) == PHYSICAL,
              'bad histogram')
    seen.add((score, tc))
    row = rows[12*score[0]+score[1]]
    for j, n in enumerate(hist):
        # Five thousandths per bin. The two highest turn-up ranks share class 8.
        row[(j+2)//5] += n * (2 if tc == 8 else 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path, help='directory containing generate.py')
    parser.add_argument('solver', type=Path, help='directory containing release_candidate.py')
    args = parser.parse_args()
    sys.path.insert(0, str(args.release.resolve()))
    import generate as g
    solver = args.solver.resolve()
    pieces = g.catalog(solver)
    manifest = g.CACHE / 'release.json'
    catalog = json.loads(manifest.read_bytes())
    g.require(catalog['complete'] and catalog['match'] == g.rc.MATCH, 'incomplete catalog')
    rows, seen = [[0]*201 for _ in range(144)], set()
    groups = collections.defaultdict(list)
    for piece in pieces.values():
        if piece.tc == 0:
            groups[piece.size].append(piece)
    g.reserve()
    with tempfile.TemporaryDirectory(dir=g.CACHE) as tmp:
        work = Path(tmp)
        compile_counter(g, solver, work)
        for group in groups.values():
            g.reserve()
            with tempfile.TemporaryDirectory(dir=work) as cache:
                archives = {t.score: g.fetch(t, Path(cache)) for t in group}
                for tc in range(9):
                    batch = [pieces[t.score, tc] for t in group]
                    for item in ordinary(g, work, batch, archives, catalog):
                        combine(g, rows, seen, *item)
            print('Validated', len(seen), 'classes', file=sys.stderr)
    for item in eleven(g, catalog):
        combine(g, rows, seen, *item)
    g.require(len(seen) == 1296 and all(sum(row) == 10*PHYSICAL for row in rows), 'incomplete export')
    print('// Generated aggregate deal counts. See offline-engine/vega.md for the release checks.')
    print("export const release = '" + g.digest(manifest) + "'")
    print('export const counts: number[][] = [')
    for row in rows:
        print('  ' + json.dumps(row, separators=(',', ':')) + ',')
    print(']')


if __name__ == '__main__':
    main()
