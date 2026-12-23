// One renderer per presentation. No persistent image buffers after dismissal.
export function renderer(cv, words, art) {
  let wide = false;
  const g = cv.getContext('2d', {
      alpha: false
    }),
    {
      sin,
      cos,
      PI,
      exp,
      sqrt,
      abs,
      pow,
      min,
      max
    } = Math,
    TAU = PI * 2,
    cream = '#ffedc2',
    gold = '#ffb34e',
    blue = '#78fafa',
    dark = '#021b21';
  let t,
    seed = 875;
  function rand() {
    seed = seed * 16807 % 2147483647;
    return seed / 2147483647;
  }
  const particles = Array.from({
    length: 350
  }, () => [rand(), rand(), rand(), rand()]);
  function clip(u) {
    return max(0, min(1, u));
  }
  function E(a, d) {
    let u = clip((t - a) / d);
    return u * u * (3 - 2 * u);
  }
  function L(a, d) {
    return clip((t - a) / d);
  }
  function pulse(a, w) {
    return exp(-(((t - a) / w) ** 2));
  }
  function save(x = 0, y = 0, r = 0, s = 1) {
    g.save();
    g.translate(x, y);
    g.rotate(r);
    g.scale(s, s);
  }
  function end() {
    g.restore();
  }
  function rect(x, y, w, h, c) {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  }
  function line(x, y, a, b, c, w = 1) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(a, b);
    g.strokeStyle = c;
    g.lineWidth = w;
    g.stroke();
  }
  function poly(p, c, stroke, w = 1) {
    g.beginPath();
    p.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.closePath();
    if (c) {
      g.fillStyle = c;
      g.fill();
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = w;
      g.stroke();
    }
  }
  function oval(x, y, a, b, c, w = 0) {
    g.beginPath();
    g.ellipse(x, y, a, b, 0, 0, TAU);
    if (w) {
      g.lineWidth = w;
      g.strokeStyle = c;
      g.stroke();
    } else {
      g.fillStyle = c;
      g.fill();
    }
  }
  function glow(x, y, r, c, alpha = 1) {
    if (r < .01) return;
    save();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha *= clip(alpha);
    let grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, c);
    grad.addColorStop(.26, c + '66');
    grad.addColorStop(1, c + '00');
    rect(x - r, y - r, 2 * r, 2 * r, grad);
    end();
  }
  function star(x, y, r, c, rotation = 0) {
    save(x, y, rotation, r);
    poly([[0, -1], [.087, -.10], [.84, 0], [.087, .10], [0, 1], [-.087, .10], [-.84, 0], [-.087, -.10]], c);
    end();
  }
  function txt(s, x, y, font, c, stroke, width) {
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = width;
      g.strokeText(s, x, y);
    }
    g.fillStyle = c;
    g.fillText(s, x, y);
  }
  function face(p, fill, i) {
    let [a, b, c] = p;
    let grad = g.createLinearGradient(a[0], a[1], b[0], b[1]);
    grad.addColorStop(0, fill);
    grad.addColorStop(.85, '#150f0c');
    grad.addColorStop(1, '#684526');
    poly(p, grad, '#e6a455', 1.15);
    save();
    g.clip();
    for (let j = 0; j < 1; j += .028) {
      let k = j * .93;
      line(a[0] + (c[0] - a[0]) * j, a[1] + (c[1] - a[1]) * j, b[0] + (c[0] - b[0]) * k, b[1] + (c[1] - b[1]) * k, '#ffe3a040', .8);
    }
    end();
  }
  function gem(x, y, size, yaw, pitch, roll, blink, fire) {
    save(x, y, roll, size);
    const R = ([x, y, z]) => {
      let X = x * cos(yaw) + z * sin(yaw),
        Z = z * cos(yaw) - x * sin(yaw),
        Y = y * cos(pitch) - Z * sin(pitch);
      Z = Z * cos(pitch) + y * sin(pitch);
      let f = 1100 / (1100 - Z);
      return [X * f, Y * f, Z];
    };
    let v = [[-221, -125, 0], [221, -125, 0], [0, 187, 0], [0, -64, -153], [-99, -66, 82], [99, -66, 82], [0, 101, 82], [0, -146, -52], [-125, 35, -48], [125, 35, -48], [0, -44, 110]].map(R);
    let facets = [[0, 7, 4], [7, 1, 5], [7, 5, 4], [0, 4, 8], [8, 4, 6], [8, 6, 2], [2, 6, 9], [6, 5, 9], [5, 1, 9], [0, 8, 3], [8, 2, 3], [2, 9, 3], [9, 1, 3], [1, 7, 3], [7, 0, 3], [4, 5, 10], [5, 6, 10], [6, 4, 10]];
    facets.map((ids, i) => ({
      p: ids.map(k => v[k]),
      i
    })).sort((a, b) => a.p.reduce((s, v) => s + v[2], 0) - b.p.reduce((s, v) => s + v[2], 0)).forEach(({
      p,
      i
    }) => {
      let lum = pow(.5 + .5 * cos(2 * yaw + i * 5.71 + pitch * 2), 6);
      face(p, 'rgb(' + (45 + 210 * lum) + ',' + (28 + 166 * lum) + ',' + (20 + 95 * lum) + ')', i);
    });
    if (cos(yaw) > .22) {
      let [cx, cy] = R([0, -10, 126]);
      poly([v[4], v[5], v[6]], '#100e0c', '#ffd692', 2);
      for (let [a, b, c] of particles.slice(0, 55)) {
        let u = sqrt(a),
          A = v[4],
          B = v[5],
          C = v[6];
        oval((1 - u) * A[0] + u * (b * B[0] + (1 - b) * C[0]), (1 - u) * A[1] + u * (b * B[1] + (1 - b) * C[1]), c, c, cream);
      }
      let color = fire > .2 ? blue : gold;
      glow(cx, cy, 145 + 100 * fire, color, .38 + fire * .5);
      save(cx, cy);
      g.scale(cos(yaw), blink);
      glow(0, 0, 58, color, .9);
      star(0, 0, 64 + fire * 45, cream, -roll);
      star(0, 0, 27, '#fff', .7);
      oval(0, 0, 11, 10, '#fff');
      end();
    }
    let [a, b] = v[1];
    star(a, b, 6 + 11 * pow(abs(sin(3 * t)), 20), cream);
    end();
  }
  function chip(x, y, r, q) {
    save(x, y, .15 * sin(q), r);
    let pts = Array.from({
      length: 5
    }, (_, j) => [cos(q + j * TAU / 5) * .62, sin(q + j * TAU / 5) * .23, sin(q + j * TAU / 5)]);
    for (let i = 0; i < 5; i++) {
      let a = pts[i],
        b = pts[(i + 1) % 5];
      if (a[0] > b[0]) {
        poly([a, b, [0, -1]], a[2] > .5 ? '#6f4124' : gold, cream, .033);
        poly([a, b, [0, 1]], a[2] > .5 ? '#1a1816' : '#88451c', gold, .039);
      }
    }
    end();
  }
  function rays(x, y, u, color = cream) {
    save(x, y);
    for (let [a, b, c, d] of particles.slice(0, 120)) {
      save(0, 0, TAU * a);
      let r = (160 + 440 * b) * (.75 + .4 * u);
      g.globalAlpha = (1 - u) * (.25 + d * .7);
      poly([[r, 0], [r + 340 * c, 5 * d], [r + 550 * c, -5 * d]], color);
      end();
    }
    end();
  }
  function shout(word, s, x, y, angle, size, color) {
    if (t < s) return;
    let u = 1 - exp(-14 * (t - s)) * cos(20 * (t - s));
    save(x, y, angle, u);
    let font = 'italic 900 ' + size + 'px Georgia';
    g.lineJoin = 'round';
    txt(word, 3, 10, font, dark, dark, 17);
    txt(word, 0, 4, font, '#92311f', '#92311f', 9);
    txt(word, 0, 0, font, color, dark, 5);
    end();
  }
  function cardBack() {
    let canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 544;
    let c = canvas.getContext('2d');
    c.scale(2, 2);
    c.beginPath();
    c.roundRect(0, 0, 192, 272, 13);
    c.clip();
    let grad = c.createLinearGradient(0, 0, 186, 242);
    grad.addColorStop(0, '#f0c683');
    grad.addColorStop(.37, '#fff2cc');
    grad.addColorStop(1, '#e4b871');
    c.fillStyle = grad;
    c.fillRect(0, 0, 192, 272);
    c.strokeStyle = '#966232';
    c.lineWidth = 2;
    c.strokeRect(7, 7, 178, 258);
    c.fillStyle = '#831d11';
    c.fillRect(9, 9, 174, 254);
    c.save();
    c.clip();
    for (let i = 0; i < 11; i++) for (let j = 0; j < 15; j++) {
      let x = 16 + i * 16,
        y = 16 + j * 17;
      c.beginPath();
      c.moveTo(x, y - 8);
      c.lineTo(x + 7, y);
      c.lineTo(x, y + 8);
      c.lineTo(x - 7, y);
      c.closePath();
      c.lineWidth = 1;
      c.strokeStyle = '#e0a561';
      c.stroke();
    }
    c.restore();
    c.fillStyle = '#701a10';
    c.beginPath();
    c.ellipse(96, 136, 45, 61, 0, 0, TAU);
    c.fill();
    c.strokeStyle = '#ffda90';
    c.lineWidth = 4;
    c.stroke();
    c.fillStyle = '#ffda90';
    c.font = '76px Georgia';
    c.textAlign = 'center';
    c.fillText('✦', 96, 160);
    return canvas;
  }
  const back = cardBack();
  function card(x, y, angle, s, lift = 0) {
    save(x, y, angle, s * (1 + lift * .14));
    g.shadowBlur = 9 + 22 * lift;
    g.shadowColor = '#000c';
    g.shadowOffsetY = 6 + 30 * lift;
    g.drawImage(back, -96, -136, 192, 272);
    end();
  }
  const amber = '#f8c781',
    sky = '#001e24',
    ink = '#080c11';
  function fade(y, h, a, b) {
    let f = g.createLinearGradient(0, y, 0, y + h);
    f.addColorStop(0, a);
    f.addColorStop(1, b);
    rect(-1000, y, 3000, h, f);
  }
  function ring(a, r) {
    return [cos(a) * r, sin(a) * r];
  }
  function drift() {
    save();
    for (let [a, b, c, d] of particles.slice(0, 76)) {
      g.globalAlpha = .45 * (.5 + .5 * sin(t * 2 + 331 * a));
      oval(540 * a + sin(t + b * 40) * 9, (960 * b + 960 - 18 * t * c) % 960, .6 + d, .6 + d, gold);
    }
    end();
  }
  function street() {
    rect(-500, -200, 1600, 1500, sky);
    if (wide) {
      save();
      g.translate(-402, 34);
      g.scale(1.4, 1.4);
      g.translate(285, -420);
    }
    g.drawImage(art.town, -285, 420, 960, 540);
    fade(409, 159, sky, '#001e2400');
    if (wide) end();
    save();
    for (let [a, b, c, d] of particles) {
      let y = wide ? 174 + b * 295 : b * 636;
      g.globalAlpha = (.57 + .41 * cos(3 * t + d * 410)) * clip((625 - y) / 115);
      let x = wide ? a * 1344 - 402 : a * 540;
      if (c > .96) star(x, y, c * 4, cream);
      else oval(x, y, .3 + c, .3 + c, cream);
    }
    end();
    if (wide) {
      save();
      g.translate(-402, 34);
      g.scale(1.4, 1.4);
      g.translate(285, -420);
    }
    glow(349, 781, 158, gold, .31 + .18 * E(1.89, .45));
    glow(236, 780, 56, gold, .22 + .05 * sin(16 * t));
    glow(354, 850, 118, gold, .23 + .04 * sin(21 * t) + .55 * E(1.95, .37));
    for (let i = 0; i < 12; i++) line(330 + 16 * sin(i * 13), 930 + i * 2, 350 + 40 * cos(i * 7 + t), 930 + i * 2, '#ffcf7866');
    if (wide) end();
  }
  function aperture() {
    const open = E(.34, .73) * (1 - .995 * pulse(1.71, .084));
    const h = 130 * open,
      ix = -58 + 120 * E(1.24, .24) - 50 * E(1.78, .24) - 12 * E(2.12, .29),
      iy = 30 * E(1.76, .22) - 30 * E(2.12, .29);
    const dive = E(2.24, .85),
      scale = 1 + .053 * E(0, 2.2) + pow(dive, 3) * (4.8 / .30 - 1.053);
    // Keep the same projected crystal at both sides of the camera cut.
    save(270, 480, 0, scale);
    g.translate(-270, -480 + (wide ? 174 : 171) * E(2.22, .59));
    street();
    save(270, wide ? 306 : 309, -.08 * (1 - dive));
    const grow = E(.09, .65);
    g.scale(grow, grow);
    glow(0, 0, 267, gold, .38 * open);
    // Starlight tightens around the lids as the eye comes into focus.
    save();
    g.globalCompositeOperation = 'lighter';
    const loose = 1 - E(.3, .88);
    for (let i = 0; i < 3; i++) {
      for (let [a, b, c, d] of particles) {
        let phase = (a * 2 - 1) * PI + .072 * t + .21 * i;
        let r = (.86 + .13 * d + loose * c) * 241;
        let x = r * cos(phase),
          y = sin(phase) * (1 - Math.pow(abs(cos(phase)), 1.5) * .44) * (h * .89 + 50 * b * b * b + loose * 188) + 5 * sin(phase * 6 + t * 2 + d);
        g.globalAlpha = (.1 + .72 * c) * (.72 + .28 * sin(5 * t + 71 * b)) * open;
        if (i === 1 && d > .957) star(x, y, 1 + c * 2, cream);
        else oval(x, y, .31 + c * .86, .3 + c * .69, gold);
      }
    }
    end();
    for (let k = 0; k < 3; k++) {
      save(0, 0, [.19, -.26, .05][k] * open);
      let r = 241 - 11 * k,
        b = (45 + 21 * k) * open;
      oval(0, 0, r, b, '#efad5088', .8);
      for (let j = 0; j < 3; j++) {
        const a = t * (.74 + k * .12) + k * 1.94 + j * 2.094;
        star(r * cos(a), b * sin(a), 4 + 2 * cos(a), cream);
      }
      end();
    }
    function lid(s, j = 0) {
      g.beginPath();
      g.moveTo(-234, 0);
      g.bezierCurveTo(-112, s * (h + j), 96, s * (h + j) * 1.11, 234, 0);
    }
    save();
    lid(-1);
    g.bezierCurveTo(96, h * 1.11, -112, h, -234, 0);
    g.clip();
    rect(-240, -160, 480, 320, '#080e16');
    for (let [a, b, c] of particles) oval(a * 470 - 235, b * 230 - 115, c, c, amber);
    save(ix, iy);
    glow(0, 0, 136, gold, .69);
    oval(0, 0, 96, 96, ink);
    for (let j = 0; j < 280; j++) {
      let a = j * TAU / 280 + t * .24,
        r = 60 + 10 * sin(j * 5.7 + t);
      line(...ring(a, r), ...ring(a + .115, 92 + 4 * sin(j * 23)), j % 5 ? '#c97532b0' : cream, j % 3 ? .78 : 1.5);
    }
    for (let r of [53, 94, 96]) oval(0, 0, r, r, '#ffd4819e', .78);
    gem(0, 0, .30, .18 * sin(t * 3) * (1 - dive), .035 * (1 - dive), -.045, 1, .08);
    end();
    end();
    for (let s of [-1, 1]) for (let j = 0; j < 16; j++) {
      lid(s, j * 1.2 * open);
      g.strokeStyle = j ? '#f9b25466' : cream;
      g.lineWidth = j ? .65 : 2;
      g.stroke();
    }
    for (let [a, b, c, d] of particles) {
      let u = a * 2 - 1,
        yy = (1 - u * u) * (h * .802 + b * b * 44) * open * (d > .5 ? 1 : -1);
      g.globalAlpha = c;
      oval(226 * u, yy + sin(t * 3 + 55 * a) * 4, c * 2.05, c * 1.7, gold);
    }
    end();
    end();
  }
  function reading(y, strength) {
    if (strength <= 0) return;
    save(270, y, t * .27, strength);
    for (let j = 0; j < 4; j++) {
      save(0, 0, j * .79 + t * .46);
      oval(0, 0, 220, 70 + j * 12, '#ffcf7780', .9);
      for (let k = 0; k < 4; k++) {
        const a = k * PI / 2 + 3 * t + j;
        star(220 * cos(a), (70 + j * 12) * sin(a), 5, cream);
      }
      end();
    }
    for (let j = 0; j < 48; j++) {
      let a = j * PI / 24;
      line(...ring(a, 204), ...ring(a, j % 4 ? 208 : 218), amber);
      if (!(j % 4)) {
        save(...ring(a, 233), a + PI / 2);
        txt('♣♦♠♥'[j / 4 % 4], 0, 0, 'bold 23px Georgia', cream);
        end();
      }
    }
    end();
  }
  function vega() {
    const first = t < 5,
      final = t >= 10.6;
    const arrive = first ? 1 - E(3.09, 1.05) : 0,
      think = E(6.35, .43) * (1 - E(7.35, .22));
    const nod = pulse(4.33, .17) + pulse(11.5, .20);
    let y = (wide ? 356 : 315) + 5 * sin(t * 3.1) + 12 * nod;
    let z = 1 + arrive * 5 + .33 * think + .13 * E(10.6, 1.8);
    let spin = TAU * E(6.59, .85);
    save(270, 480, 0, z);
    g.translate(-270, -(480 + (y - 480) * arrive - 65 * think - 30 * E(10.6, 1.8)));
    if (wide) {
      g.drawImage(art.room, -423, 51, 1386, 780);
      for (let x of [-232, 775]) glow(x, 248, 147, gold, .25 + .04 * cos(30 * t + x));
    } else {
      rect(-80, -100, 720, 1200, '#030d10');
      g.drawImage(art.player, -34, 104, 608, 760);
      fade(101, 76, '#030d10', '#030d1000');
      fade(813, 52, '#140b0500', '#140b05');
      rect(-34, 865, 608, 200, '#140b05');
      for (let x of [45, 494]) glow(x, 219, 116, gold, .18 + .04 * cos(30 * t + x));
    }
    drift();
    reading(y, think);
    let yaw = spin + (.15 * sin(3 * t) + .06 * nod) * (1 - arrive);
    let roll = -.045 + (.098 * sin(t * 2) - .21 * nod + .33 * think) * (1 - arrive);
    for (let front of [false, true]) {
      for (let j = -1; j <= 1; j++) {
        let a = j * 2.094 + t * 1.65 + spin;
        if (sin(a) > 0 !== front) continue;
        let radius = 65 + 116 * think;
        chip(270 + radius * cos(a), y - 155 + 14 * sin(a) + think * (155 + 80 * sin(a)), 14 + j * 3, a * 2);
      }
      if (!front) gem(270, y, .8, yaw, .09 * sin(t * 2) * (1 - arrive), roll, 1 - .96 * pulse(4.23, .082) - .96 * pulse(11.43, .087), .08 + .10 * think);
    }
    end();
    if (!first && !final && t >= 7.48) {
      rays(270, 320, L(7.48, .46), gold);
      shout(words.raise, 7.48, wide ? min(663, 270 + cv.width / cv.height * 310 - 230) : 270, wide ? 489 : 598, -.08, words.raise.length > 5 ? 113 : 128, cream);
    }
    if (final) {
      save();
      g.globalAlpha = E(10.77, .45);
      if (wide) g.translate(0, -113);
      fade(572, 203, '#09080500', '#090805f9');
      rect(-500, 775, 1600, 310, '#090805f9');
      let yy = 772 + 19 * (1 - E(10.77, .54));
      for (let i of [-1, 1]) line(270 + i * 20, yy - 55, 270 + i * 176, yy - 55, amber, 1.3);
      star(270, yy - 55, 12, amber);
      txt(words.title, 270, yy, 'bold 48px Georgia', cream);
      txt('B  A  I  X  A  D  A', 270, yy + 59, 'bold 20px Georgia', gold);
      end();
    }
  }
  function opponent() {
    const shock = t >= 8.35,
      slam = t >= 5.53 && !shock;
    let index = shock ? 3 : slam ? 2 : t >= 5.02 ? 1 : 0;
    let w = art.dante.width / 2,
      h = art.dante.height / 2;
    let jump = E(8.49, .24),
      z = shock ? 1.36 + .86 * jump : slam ? 1.32 + .19 * pulse(5.59, .096) : 1.33 + .17 * E(4.62, .95);
    let left = shock ? 644 + 14 * jump : slam ? 628 : 643;
    let top = shock ? 358 - 127 * jump : 345;
    if (wide) {
      z = shock ? 1.09 + .73 * jump : slam ? 1.11 + .085 * pulse(5.59, .096) : 1.07 + .12 * E(4.62, .95);
      top = shock ? 326 - 133 * jump : 320;
    }
    if (!wide) {
      z = Math.max(z, 1.62);
      top = Math.max(351, top + 22 * (1 - jump)) * (1 - jump) + 260 * jump;
    }
    if (wide && slam) top = 422;
    save(270, 480, 0, z);
    g.translate(-left, -top);
    g.drawImage(art.dante, index % 2 * w + 2, (index >> 1) * h + 2, w - 4, h - 4, 0, 0, 1280, 720);
    if (index === 1) star(644, 207, 21 * pulse(5.19, .105), cream, t * 1.2);
    end();
    drift();
    if (slam) {
      rays(wide ? -5 : 97, wide ? 761 : 874, L(5.53, .44));
      shout(words.call, 5.54, wide ? min(625, 270 + cv.width / cv.height * 310 - 230) : 270, wide ? 352 : 642, -.115, words.call.length > 6 ? 82 : 94, cream);
    }
  }
  function fold() {
    let f = E(9.24, 1.25);
    save(270, 480, -.052 * f, 1.11 + .07 * f);
    if (wide) g.drawImage(art.wood, -705, -540, 1410, 1080);
    else g.drawImage(art.wood, -355, -540, 710, 1080);
    if (wide) g.scale(.8, .8);
    glow(0, 0, 480, gold, .19);
    for (let i = -1; i <= 1; i++) card(i * 124, -220 + abs(i) * 9, .08 * i, .6);
    for (let i = -1; i <= 1; i++) {
      let u = E(9.31 + .083 * (i + 1), .37);
      card(i * 116 * (1 - .75 * u) - 29 * u, 230 - 226 * u + abs(i) * 15, .13 * i + u * (i * .14 - .2), .62, sin(u * PI));
    }
    end();
    save();
    g.globalAlpha = E(9.65, .16);
    txt(words.fold, 270, (wide ? 644 : 743) + 12 * (1 - E(9.65, .27)), 'italic bold 68px Georgia', cream, ink, 5);
    end();
  }
  // [soundtrack seconds, animation seconds]. Keep the quick reactions at full speed.
  const cues = [
    [0, 0],
    [.38, .34],
    [1.6, 1.08],
    [2.3, 1.35],
    [2.83, 1.76],
    [3.8, 2.24],
    [4.74, 3.09],
    [5.98, 4.15],
    [7.42, 4.62],
    [8.29, 5.02],
    [9.18, 5.53],
    [9.45, 5.78],
    [10.58, 6.35],
    [11.26, 6.59],
    [12.34, 7.48],
    [12.60, 7.72],
    [13.93, 8.35],
    [14.12, 8.49],
    [14.43, 8.74],
    [15.37, 9.24],
    [15.6, 9.31],
    [16.04, 9.65],
    [17.55, 10.6],
    [18.4, 11.19],
    [19.55, 12.09],
    [20, 12.5]
  ];
  function frame(time) {
    wide = cv.width > cv.height;
    const j = cues.findIndex(([sec]) => sec > time);
    if (j <= 0) t = time < 0 ? 0 : 12.5;
    else {
      const [a, b] = cues[j - 1],
        [c, d] = cues[j];
      t = b + (time - a) * (d - b) / (c - a);
    }
    // Keep the outer cards, calls and end title visible on short screens.
    // At the reference phone ratio each composition fills the screen.
    const k = wide
      ? max(cv.height / 620, min(cv.width / 1344, cv.height / 550))
      : min(cv.width / 522, cv.height / 940);
    g.setTransform(k, 0, 0, k, cv.width / 2 - 270 * k, cv.height / 2 - 480 * k);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    rect(-1800, -800, 4000, 2600, ink);
    if (t < 3.09) aperture();
    else if (t < 4.62) vega();
    else if (t < 6.35) opponent();
    else if (t < 8.35) vega();
    else if (t < 9.24) opponent();
    else if (t < 10.6) fold();
    else vega();
    if (!wide) {
      fade(-98, 150, '#06090b', '#06090b00');
      fade(906, 151, '#09070500', '#090705');
    }
    let shade = g.createRadialGradient(270, 440, wide ? 314 : 225, 270, 440, wide ? 865 : 675);
    shade.addColorStop(0, '#06040100');
    shade.addColorStop(1, t < 3.1 ? '#05020368' : '#050203a9');
    rect(-500, -200, 1600, 1400, shade);
    save();
    g.globalAlpha = .23 * pulse(5.54, .046) + .37 * pulse(7.48, .063);
    rect(-500, -200, 1600, 1400, cream);
    g.globalAlpha = 1 - E(0, .24) + E(12.09, .41);
    rect(-500, -200, 1600, 1400, '#090807');
    end();
  }
  return frame;
}
