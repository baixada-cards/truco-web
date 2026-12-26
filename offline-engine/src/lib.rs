use rand::{seq::SliceRandom, Rng, SeedableRng};
use rand_chacha::ChaCha12Rng;
use serde::{Deserialize, Serialize};
use std::cell::Cell;
use truco_bot_core::{
    choose_decision_for_match, choose_persona_decision, turn_for_match, BotDecision, BotProfile,
    HeuristicBot, Persona, PersonaMemory, SimpleTrainerBot, UniformRandomBot,
};
use truco_engine::{
    Action, Card, Hands, Match, MatchSnapshot, MatchState, Player, PlayerMatchView, Rank, Score,
    Suit, Turnup,
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum BotKind {
    Bento,
    Zeca,
    Lucia,
    Helena,
    Random,
    Simple,
    Solver,
    #[default]
    Heuristic,
}

impl BotKind {
    fn persona(self) -> Option<Persona> {
        match self {
            Self::Bento => Some(Persona::Bento),
            Self::Zeca => Some(Persona::Zeca),
            Self::Lucia => Some(Persona::Lucia),
            Self::Helena => Some(Persona::Helena),
            Self::Solver | Self::Random | Self::Simple | Self::Heuristic => None,
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Options {
    opening_score: Option<Score>,
    opening_deal: Option<(Turnup, Hands)>,
    human_player: Option<Player>,
    starting_dealer: Option<Player>,
    bot_kind: Option<BotKind>,
    bot_profile: Option<BotProfile>,
    seed: Option<u64>,
    #[serde(default)]
    defer_bot_eleven: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Operation {
    Create,
    Action,
    Solver,
    Deal,
    Advance,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    op: Operation,
    #[serde(default)]
    options: Options,
    previous: Option<Record>,
    action: Option<Action>,
    seed: u64,
    match_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    match_id: String,
    human_player: Player,
    bot_player: Player,
    bot_kind: BotKind,
    bot_profile: BotProfile,
    bot_model: Option<String>,
    last_bot_decision: Option<BotDecision>,
    pending_bot_override: Option<()>,
    notice: Option<String>,
    state: MatchState,
    public_view: MatchSnapshot,
    player_view: PlayerMatchView,
    legal_actions: Vec<Action>,
}

/// Store stream positions alongside the chosen seed. ChaCha12 is the generator
/// behind rand 0.8's StdRng, with a restorable word position for offline reloads.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Streams {
    seed: u64,
    deal_position: u64,
    bot_position: u64,
    #[serde(default)]
    memory: PersonaMemory,
}

#[derive(Serialize, Deserialize)]
struct Record {
    session: Session,
    streams: Streams,
}

fn seeded_rng(seed: u64, stream: u64, position: u64) -> ChaCha12Rng {
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&(seed ^ stream).to_le_bytes());
    let mut rng = ChaCha12Rng::from_seed(bytes);
    rng.set_word_pos(position.into());
    rng
}

fn bot_stream(kind: BotKind) -> u64 {
    match kind {
        BotKind::Bento => 0xB07_0004,
        BotKind::Zeca => 0xB07_0005,
        BotKind::Lucia => 0xB07_0006,
        BotKind::Helena => 0xB07_0007,
        BotKind::Random => 0xB07_0001,
        BotKind::Simple => 0xB07_0002,
        BotKind::Heuristic => 0xB07_0003,
        BotKind::Solver => 0xB07_0008,
    }
}

// The same uniformly shuffled forty-card deal and strength ordering as
// truco-server's deal.rs. The engine validates the hand and owns all game rules.
fn deal(game: &mut Match, rng: &mut ChaCha12Rng) -> Result<(), String> {
    let ranks = [
        Rank::Four,
        Rank::Five,
        Rank::Six,
        Rank::Seven,
        Rank::Queen,
        Rank::Jack,
        Rank::King,
        Rank::Ace,
        Rank::Two,
        Rank::Three,
    ];
    let suits = [Suit::Diamonds, Suit::Spades, Suit::Hearts, Suit::Clubs];
    let mut deck: Vec<_> = ranks
        .into_iter()
        .flat_map(|rank| suits.map(|suit| (rank, suit)))
        .collect();
    deck.shuffle(rng);
    let turnup = Turnup {
        rank: deck[6].0,
        suit: deck[6].1,
    };
    let hand = |player: Player, mut faces: Vec<(Rank, Suit)>| {
        faces.sort_by_key(|&(rank, suit)| {
            if rank == turnup.rank.next_for_manilha() {
                10 + suit.manilha_strength()
            } else {
                rank.index()
            }
        });
        faces
            .into_iter()
            .enumerate()
            .map(|(index, (rank, suit))| Card {
                id: format!("p{player}c{index}").into(),
                rank,
                suit,
            })
            .collect()
    };
    let hands = Hands {
        zero: hand(0, deck[..3].to_vec()),
        one: hand(1, deck[3..6].to_vec()),
    };
    game.start_hand(turnup, hands)
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn advance(
    game: &mut Match,
    bot_player: Player,
    kind: BotKind,
    profile: BotProfile,
    rng: &mut ChaCha12Rng,
    last_decision: &mut Option<BotDecision>,
    memory: &mut PersonaMemory,
) -> Result<(), String> {
    while game.current_player() == Some(bot_player) {
        let decision = if let Some(persona) = kind.persona() {
            let turn = turn_for_match(game, bot_player).map_err(|error| error.to_string())?;
            choose_persona_decision(persona, memory, &turn, rng)
        } else {
            match kind {
                BotKind::Random => choose_decision_for_match(
                    &mut UniformRandomBot::new(&mut *rng),
                    game,
                    bot_player,
                ),
                BotKind::Simple => choose_decision_for_match(
                    &mut SimpleTrainerBot::new(&mut *rng),
                    game,
                    bot_player,
                ),
                BotKind::Heuristic => choose_decision_for_match(
                    &mut HeuristicBot::new(&mut *rng, profile),
                    game,
                    bot_player,
                ),
                _ => unreachable!("personas are handled above"),
            }
        }
        .map_err(|error| error.to_string())?;
        game.apply_action(bot_player, &decision.action)
            .map_err(|error| error.to_string())?;
        *last_decision = Some(decision);
    }
    Ok(())
}

fn snapshot(
    game: &Match,
    match_id: String,
    human: Player,
    kind: BotKind,
    profile: BotProfile,
    last_decision: Option<BotDecision>,
) -> Result<Session, String> {
    let legal_actions = match game.current_player() {
        Some(player) => game
            .legal_actions(player)
            .map_err(|error| error.to_string())?,
        None => Vec::new(),
    };
    Ok(Session {
        match_id,
        human_player: human,
        bot_player: 1 - human,
        bot_kind: kind,
        bot_profile: profile,
        bot_model: None,
        last_bot_decision: last_decision,
        pending_bot_override: None,
        notice: None,
        state: game.export_state(),
        public_view: game.public_view(),
        player_view: game.player_view(human).map_err(|error| error.to_string())?,
        legal_actions,
    })
}

fn operate(request: Request) -> Result<Record, String> {
    let options = request.options;
    let (mut game, human, kind, profile, mut last_decision, mut streams) = match request.op {
        Operation::Create => {
            let human = options.human_player.unwrap_or(0);
            if human > 1 {
                return Err("invalid human player".into());
            }
            let seed = options.seed.unwrap_or(request.seed);
            // The web launcher normally chooses the dealer; derive a random seat
            // when the caller leaves it unspecified.
            let dealer = options
                .starting_dealer
                .unwrap_or_else(|| seeded_rng(seed, 0, 0).gen_range(0..=1));
            if options.bot_kind != Some(BotKind::Solver)
                && (options.opening_score.is_some() || options.opening_deal.is_some())
            {
                return Err("custom opening requires solver".into());
            }
            let game = Match::new(
                dealer,
                options.opening_score.unwrap_or(Score { zero: 0, one: 0 }),
            )
            .map_err(|error| error.to_string())?;
            (
                game,
                human,
                options.bot_kind.unwrap_or_default(),
                options.bot_profile.unwrap_or_default(),
                None,
                Streams {
                    seed,
                    deal_position: 0,
                    bot_position: 0,
                    memory: PersonaMemory::default(),
                },
            )
        }
        _ => {
            let record = request.previous.ok_or("missing previous match")?;
            let session = record.session;
            if session.match_id != request.match_id
                || session.human_player > 1
                || session.bot_player != 1 - session.human_player
            {
                return Err("invalid previous match".into());
            }
            let game = Match::from_state(session.state).map_err(|error| error.to_string())?;
            (
                game,
                session.human_player,
                session.bot_kind,
                session.bot_profile,
                session.last_bot_decision,
                record.streams,
            )
        }
    };
    let mut deal_rng = seeded_rng(streams.seed, 0xD3A1_C001, streams.deal_position);
    let mut bot_rng = seeded_rng(streams.seed, bot_stream(kind), streams.bot_position);
    match request.op {
        Operation::Create if options.opening_deal.is_some() => {
            let (turnup, hands) = options.opening_deal.unwrap();
            game.start_hand(turnup, hands)
                .map_err(|error| error.to_string())?;
        }
        Operation::Create | Operation::Deal => deal(&mut game, &mut deal_rng)?,
        Operation::Solver => {
            if kind != BotKind::Solver {
                return Err("unexpected external move".into());
            }
            let action = request.action.ok_or("missing action")?;
            game.apply_action(1 - human, &action)
                .map_err(|error| error.to_string())?;
        }
        Operation::Action => {
            let action = request.action.ok_or("missing action")?;
            game.apply_action(human, &action)
                .map_err(|error| error.to_string())?;
            if kind.persona().is_some() {
                streams.memory.observe_human_action(&action);
            }
        }
        Operation::Advance => {}
    }
    let defer = matches!(request.op, Operation::Deal)
        && options.defer_bot_eleven
        && game.current_player() == Some(1 - human)
        && game
            .current_hand()
            .is_some_and(|hand| hand.state().pending_decision.is_some());
    if !defer && kind != BotKind::Solver {
        advance(
            &mut game,
            1 - human,
            kind,
            profile,
            &mut bot_rng,
            &mut last_decision,
            &mut streams.memory,
        )?;
    }
    streams.deal_position = deal_rng.get_word_pos() as u64;
    streams.bot_position = bot_rng.get_word_pos() as u64;
    Ok(Record {
        session: snapshot(&game, request.match_id, human, kind, profile, last_decision)?,
        streams,
    })
}

thread_local! { static RESULT_LEN: Cell<usize> = const { Cell::new(0) }; }

/// Allocate exactly `len` bytes. The caller owns the returned buffer.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0; len].into_boxed_slice()) as *mut u8
}

/// Decode the input record and return an independently owned UTF-8 JSON buffer.
/// The caller frees both buffers with their exact lengths after copying.
/// # Safety
/// `ptr` must refer to `len` initialized bytes allocated by `alloc`.
#[no_mangle]
pub unsafe extern "C" fn run(ptr: *const u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let response = serde_json::from_slice::<Request>(input)
        .map_err(|error| error.to_string())
        .and_then(operate);
    let bytes = match response {
        Ok(record) => serde_json::to_vec(&record),
        Err(error) => serde_json::to_vec(&serde_json::json!({ "error": error })),
    }
    .unwrap_or_else(|_| b"{\"error\":\"cannot encode offline result\"}".to_vec());
    RESULT_LEN.with(|length| length.set(bytes.len()));
    Box::into_raw(bytes.into_boxed_slice()) as *mut u8
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    RESULT_LEN.with(Cell::get)
}

/// # Safety
/// `ptr` must refer to a live buffer from `alloc` or `run`, with its exact length.
#[no_mangle]
pub unsafe extern "C" fn free_buffer(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        unsafe { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len))) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{rngs::StdRng, RngCore};

    fn request(value: serde_json::Value) -> Record {
        operate(serde_json::from_value(value).unwrap()).unwrap()
    }

    #[test]
    fn streams_match_server_rng_and_resume_exactly() {
        for stream in [
            0xD3A1_C001,
            0xB07_0001,
            0xB07_0002,
            0xB07_0003,
            0xB07_0004,
            0xB07_0005,
            0xB07_0006,
            0xB07_0007,
        ] {
            let mut bytes = [0_u8; 32];
            bytes[..8].copy_from_slice(&(42_u64 ^ stream).to_le_bytes());
            let mut server = StdRng::from_seed(bytes);
            let mut local = seeded_rng(42, stream, 0);
            for _ in 0..19 {
                assert_eq!(server.next_u32(), local.next_u32());
            }
            let mut resumed = seeded_rng(42, stream, local.get_word_pos() as u64);
            for _ in 0..19 {
                assert_eq!(server.next_u64(), resumed.next_u64());
            }
        }
    }

    #[test]
    fn local_bots_finish_matches_through_serialized_records() {
        for kind in [
            "bento",
            "zeca",
            "lucia",
            "helena",
            "random",
            "simple",
            "heuristic",
        ] {
            let mut record = request(serde_json::json!({
                "op":"create", "matchId":"test", "seed":7,
                "options":{"botKind":kind,"startingDealer":1,"seed":42}
            }));
            for index in 0..250 {
                if record.session.public_view.winner.is_some() {
                    break;
                }
                let action = record.session.legal_actions.first().cloned();
                let op = if record.session.public_view.hand_in_progress {
                    "action"
                } else {
                    "deal"
                };
                if op == "action" {
                    assert_eq!(record.session.public_view.current_player, Some(0));
                }
                let input = serde_json::json!({ "op":op, "matchId":"test", "seed":index, "previous":record, "action":action });
                record = request(input);
            }
            assert!(
                record.session.public_view.winner.is_some(),
                "{kind} did not finish"
            );
            assert!(record.session.legal_actions.is_empty());
        }
    }

    #[test]
    fn persona_memory_survives_retries_and_record_reload() {
        let record = request(serde_json::json!({
            "op":"create", "matchId":"test", "seed":42,
            "options":{"botKind":"helena", "startingDealer":1}
        }));
        let raise = record
            .session
            .legal_actions
            .iter()
            .find(|action| matches!(action, Action::Raise { .. }))
            .unwrap();
        let mut expected = record.streams.memory.clone();
        expected.observe_human_action(raise);
        let input = serde_json::json!({
            "op":"action", "matchId":"test", "seed":99,
            "previous":record, "action":raise
        });
        let advanced = request(input.clone());
        assert_eq!(
            serde_json::to_value(expected).unwrap(),
            serde_json::to_value(&advanced.streams.memory).unwrap()
        );
        assert_eq!(
            serde_json::to_value(advanced).unwrap(),
            serde_json::to_value(request(input)).unwrap()
        );
    }

    #[test]
    fn previous_records_without_memory_still_resume() {
        let record = request(serde_json::json!({
            "op":"create", "matchId":"test", "seed":42,
            "options":{"botKind":"simple", "startingDealer":1}
        }));
        let mut input = serde_json::json!({
            "op":"action", "matchId":"test", "seed":99,
            "previous":record, "action":record.session.legal_actions[0]
        });
        let expected = serde_json::to_value(request(input.clone())).unwrap();
        input["previous"]["streams"]
            .as_object_mut()
            .unwrap()
            .remove("memory");
        assert_eq!(expected, serde_json::to_value(request(input)).unwrap());
    }

    #[test]
    fn seeded_create_replays_and_an_invalid_action_preserves_previous_record() {
        let input = serde_json::json!({ "op":"create", "matchId":"test", "seed":1,
            "options":{"botKind":"random","startingDealer":1,"seed":42} });
        let record = request(input.clone());
        let original = serde_json::to_value(&record).unwrap();
        let mut retry = input;
        retry["seed"] = serde_json::json!(102);
        assert_eq!(original, serde_json::to_value(request(retry)).unwrap());
        let invalid = serde_json::json!({ "op":"action", "matchId":"test", "seed":43,
            "previous":original, "action":{"type":"play_face_up","card_id":"not-in-hand"} });
        assert!(operate(serde_json::from_value(invalid).unwrap()).is_err());
    }

    #[test]
    fn next_deal_can_defer_a_bot_eleven_decision_until_advance() {
        let game = Match::new(1, Score { zero: 0, one: 11 }).unwrap();
        let record = Record {
            session: snapshot(
                &game,
                "eleven".into(),
                0,
                BotKind::Simple,
                BotProfile::Balanced,
                None,
            )
            .unwrap(),
            streams: Streams {
                seed: 42,
                deal_position: 0,
                bot_position: 0,
                memory: PersonaMemory::default(),
            },
        };
        let deferred = request(
            serde_json::json!({ "op":"deal", "matchId":"eleven", "seed":1,
            "options":{"deferBotEleven":true}, "previous":record }),
        );
        assert_eq!(deferred.session.public_view.current_player, Some(1));
        assert!(deferred
            .session
            .state
            .current_hand
            .as_ref()
            .unwrap()
            .state
            .pending_decision
            .is_some());
        let resumed = request(
            serde_json::json!({ "op":"advance", "matchId":"eleven", "seed":2,
            "previous":deferred }),
        );
        assert!(resumed
            .session
            .state
            .current_hand
            .as_ref()
            .unwrap()
            .state
            .pending_decision
            .is_none());
        assert_ne!(resumed.session.public_view.current_player, Some(1));
    }

    #[test]
    fn external_policy_cannot_move_out_of_turn() {
        let create = serde_json::json!({"op":"create","matchId":"test","seed":42,
            "options":{"botKind":"solver","startingDealer":0,"openingScore":{"0":2,"1":4}}});
        let record = request(create.clone());
        assert_eq!(record.session.public_view.current_player, Some(1));
        assert_eq!(record.session.public_view.score.zero, 2);
        let mut step = serde_json::json!({"op":"action","matchId":"test","seed":0,
            "previous":record,"action":{"type":"raise","to":3}});
        assert!(operate(serde_json::from_value(step.clone()).unwrap()).is_err());
        step["op"] = serde_json::json!("solver");
        let next = request(step.clone());
        assert_eq!(next.session.public_view.current_player, Some(0));
        step["previous"] = serde_json::to_value(next).unwrap();
        assert!(operate(serde_json::from_value(step).unwrap()).is_err());
        let mut fixed = create;
        let state = record.session.state.current_hand.unwrap().state;
        fixed["options"]["openingDeal"] = serde_json::json!([state.turnup, state.hands]);
        let result = request(fixed);
        assert_eq!(
            result.session.state.current_hand.unwrap().state.hands,
            state.hands
        );
    }
}
