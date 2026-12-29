// Fight logic. Pure TypeScript with no three.js: a fixed 60 Hz state machine on a 1D line (a 2.5D fighter).
// Rendering and animation just read the state this produces.

export type State = "idle" | "walk" | "attack" | "block" | "hitstun" | "ko";
export type Phase = "fight" | "roundOver" | "matchOver";

export interface Move {
  name: "jab" | "kick";
  startup: number; // frames before the hit can connect
  active: number; // frames the hit can connect
  recovery: number; // frames after, where the fighter is open
  damage: number;
  reach: number; // metres from the attacker's centre, past the body radius
  hitstun: number;
  push: number; // knockback in metres
}

export const MOVES: Record<Move["name"], Move> = {
  jab: { name: "jab", startup: 6, active: 3, recovery: 10, damage: 6, reach: 0.9, hitstun: 13, push: 0.12 },
  kick: { name: "kick", startup: 11, active: 4, recovery: 18, damage: 12, reach: 1.25, hitstun: 20, push: 0.25 },
};

export interface Fighter {
  x: number;
  facing: 1 | -1;
  hp: number;
  state: State;
  frame: number;
  move: Move | null;
  hit: boolean; // current attack already connected
  stun: number;
  wins: number;
}

export interface Input { left: boolean; right: boolean; jab: boolean; kick: boolean }

export interface Game {
  f: [Fighter, Fighter];
  prev: [Input, Input];
  timer: number;
  round: number;
  phase: Phase;
  phaseFrame: number;
  winner: number; // 0, 1, or -1 for a draw
}

export const MAX_HP = 100;
const STAGE = 4; // half-width of the arena in metres
const BODY = 0.35; // body radius
const WALK = 0.035; // metres per frame
const BACK = 0.025;
const ROUND_SECONDS = 60;
const ROUNDS_TO_WIN = 2;
const NO_INPUT: Input = { left: false, right: false, jab: false, kick: false };

const fighter = (x: number, facing: 1 | -1, wins = 0): Fighter => ({
  x, facing, hp: MAX_HP, state: "idle", frame: 0, move: null, hit: false, stun: 0, wins,
});

export function newGame(): Game {
  return {
    f: [fighter(-1.5, 1), fighter(1.5, -1)],
    prev: [NO_INPUT, NO_INPUT],
    timer: ROUND_SECONDS, round: 1, phase: "fight", phaseFrame: 0, winner: -1,
  };
}

function nextRound(g: Game) {
  g.f = [fighter(-1.5, 1, g.f[0].wins), fighter(1.5, -1, g.f[1].wins)];
  g.timer = ROUND_SECONDS;
  g.round++;
  g.phase = "fight";
  g.phaseFrame = 0;
}

function tickFighter(g: Game, i: 0 | 1, inp: Input) {
  const me = g.f[i];
  const foe = g.f[1 - i];
  const p = g.prev[i];
  const jab = inp.jab && !p.jab;
  const kick = inp.kick && !p.kick;
  if (me.state === "ko") return;

  if (me.state !== "attack" && me.state !== "hitstun") me.facing = foe.x >= me.x ? 1 : -1;
  const back = me.facing === 1 ? inp.left : inp.right;
  const fwd = me.facing === 1 ? inp.right : inp.left;

  if (me.state === "hitstun") {
    if (--me.stun <= 0) me.state = "idle";
  } else if (me.state === "attack" && me.move) {
    me.frame++;
    const m = me.move;
    if (!me.hit && me.frame >= m.startup && me.frame < m.startup + m.active) tryHit(me, foe, m);
    if (me.frame >= m.startup + m.active + m.recovery) { me.state = "idle"; me.move = null; }
  } else if (jab || kick) {
    me.state = "attack";
    me.move = kick ? MOVES.kick : MOVES.jab;
    me.frame = 0;
    me.hit = false;
  } else if (back && !fwd) {
    me.state = "block"; // holding back guards, and you drift backwards
    me.x -= me.facing * BACK;
  } else if (fwd && !back) {
    me.state = "walk";
    me.x += me.facing * WALK;
  } else {
    me.state = "idle";
  }
}

function tryHit(me: Fighter, foe: Fighter, m: Move) {
  const dist = (foe.x - me.x) * me.facing;
  if (dist > m.reach + BODY || dist < -BODY || foe.state === "ko") return;
  me.hit = true;
  if (foe.state === "block" && foe.facing === -me.facing) {
    foe.hp = Math.max(0, foe.hp - Math.ceil(m.damage * 0.1)); // chip damage
    foe.x += me.facing * m.push * 0.5;
  } else {
    foe.hp = Math.max(0, foe.hp - m.damage);
    foe.state = foe.hp > 0 ? "hitstun" : "ko";
    foe.stun = m.hitstun;
    foe.move = null;
    foe.x += me.facing * m.push;
  }
}

export function step(g: Game, inp: [Input, Input]) {
  if (g.phase !== "fight") {
    if (++g.phaseFrame > 150 && g.phase === "roundOver") nextRound(g);
    return;
  }
  g.timer -= 1 / 60;
  tickFighter(g, 0, inp[0]);
  tickFighter(g, 1, inp[1]);

  const [a, b] = g.f;
  const gap = b.x - a.x;
  if (Math.abs(gap) < BODY * 2) { // keep bodies from overlapping
    const push = (BODY * 2 - Math.abs(gap)) / 2;
    const s = gap >= 0 ? 1 : -1;
    a.x -= s * push;
    b.x += s * push;
  }
  a.x = Math.max(-STAGE, Math.min(STAGE, a.x));
  b.x = Math.max(-STAGE, Math.min(STAGE, b.x));

  if (g.timer <= 0 || a.hp <= 0 || b.hp <= 0) {
    g.winner = a.hp > b.hp ? 0 : b.hp > a.hp ? 1 : -1;
    if (g.winner >= 0) g.f[g.winner].wins++;
    g.phase = g.f.some((f) => f.wins >= ROUNDS_TO_WIN) ? "matchOver" : "roundOver";
    g.phaseFrame = 0;
  }
  g.prev = [{ ...inp[0] }, { ...inp[1] }];
}

/** A very simple opponent so you can test alone. */
export function cpuInput(g: Game, i: 0 | 1): Input {
  const me = g.f[i];
  const foe = g.f[1 - i];
  const d = Math.abs(foe.x - me.x);
  const toward = foe.x > me.x ? "right" : "left";
  const away = toward === "right" ? "left" : "right";
  const inp: Input = { left: false, right: false, jab: false, kick: false };
  const r = Math.random();
  if (d > 1.3) inp[toward] = true;
  else if (r < 0.03) inp.jab = true;
  else if (r < 0.05) inp.kick = true;
  else if (r < 0.09) inp[away] = true;
  return inp;
}
