import type { PluginTheme } from "@getpaseo/plugin";
import type { PaseoAgent } from "./host-types.ts";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type { BotBubble } from "./use-feed.ts";
import { crewStateLabel, botOf, botRoleOf, displayTitle, matches, roleOf } from "./model.ts";
import { t } from "../shared/locales.ts";
import { fmt } from "./editors/form-logic.ts";
import type { CrewNode, CrewState } from "./model.ts";
import { FadeIn, Mover, Strip, afterPaint, createMotion, useFollow, useMotion, type Motion } from "./motion.tsx";
import { glideAt, loopOf, restingAt, type Cycle } from "./motion-model.ts";
import {
  DESK_WIDTH,
  type Act,
  type Desk,
  type Emote,
  type Office,
  type Point,
  type Presence,
  type Rect,
  type Room,
  type RoutinePropState,
} from "./office-model.ts";
import { CHARACTER_FRAMES, type CharacterPose, type CharacterRole, type Facing } from "./pixel/characters.ts";
import type { EmoteId } from "./pixel/emotes.ts";
import { blit, drawn, type Bitmap, type Canvas } from "./pixel/grid.ts";
import { SHADOW_OF, slotIndex, lookFor, officePalette } from "./pixel/palette.ts";
import { tag } from "./pixel/bubble.ts";
import {
  PROPS,
  TILE as ART_TILE,
  archiveLevel,
  door,
  prop,
  tile,
  type ScreenState,
  type TileId,
} from "./pixel/props.ts";
import { crispScale } from "./pixel/scale.ts";
import { Sprite, anchored, deviceCrispScale, deviceSnap } from "./pixel/sprite.tsx";
import { characterAnimation, deskAnimation, emoteAnimation, stateIcon, type Animation } from "./pixel/anim.ts";

/**
 * The office scene: rooms, desks, characters, status dots and the approval
 * plates over the heads. The mechanism is agent-lobby@0.1.6 `client/office.tsx`
 * with its `scene-model.ts`, `sprites.tsx` and `backdrop.ts` folded in here
 * (MIT), adapted to the v1.5.1 bot mapping: a room is a bot, its chat agents
 * sit at the desks, its sub-agents stand in the lounge as visitors, and agents
 * that belong to no bot are not drawn at all. There are no travelling markers:
 * bots-plus has no inter-agent message channel, and the only bubble is
 * approval metadata.
 *
 * Two red lines shape the plates: Chinese text never enters a pixel font (a
 * plate is React Native `Text` on a themed view), and everything a plate says
 * is also in the character's accessibility label.
 */

const DIMMED = 0.28;
/**
 * Characters are stacked by the row they stand on. Messages and speech are not
 * part of the room: they sit above every character, emote and desk in it.
 */
const ABOVE_ROOM = 100_000;

// ─────────────────────────────────────────────────────────────────────────────
// Scale
// ─────────────────────────────────────────────────────────────────────────────

/** A tile is 16 art pixels; the scene draws it at a whole multiple. */
export const TILE = ART_TILE;
/** A character is one tile wide and one and a half tall, standing on the bottom of its tile. */
export const CHARACTER_HEIGHT = 1.5;
export const MIN_TOUCH = 44;
/** Layout pixels per art pixel the office aims for: a character about 19 by 29. */
export const SCENE_SCALE = 1.2;
/** A room of two desks across with its pantry and lounge under them is this many tiles wide. */
export const SCENE_MIN_TILES = 9;

export interface SceneScale {
  scale: number;
  /** Pixels per tile. */
  tile: number;
  /** How many tiles fit across. */
  widthTiles: number;
}

/**
 * How big the office is drawn. It lives in a side pane and is meant to be
 * glanced at, so it is small, and the same size on every screen: the size the
 * screen can draw without blur (one art pixel a whole number of device pixels)
 * that is nearest to `SCENE_SCALE`, and never under one to one. That is 1.2 on
 * a 1.67× screen, 1 on a 2× or a 1× screen, 1.33 on a 3× one. Words do not
 * shrink with it: plates have a size of their own.
 */
export function sceneScale(widthPx: number, pixelRatio = 2): SceneScale {
  const width = Math.max(0, Math.floor(widthPx));
  const least = Math.ceil(pixelRatio - 1e-6) / pixelRatio;
  const below = Math.floor(SCENE_SCALE * pixelRatio + 1e-6) / pixelRatio;
  const above = Math.ceil(SCENE_SCALE * pixelRatio - 1e-6) / pixelRatio;
  // The nearer of the two crisp sizes either side of the aim; the smaller on a tie.
  const nearest = SCENE_SCALE - below <= above - SCENE_SCALE ? below : above;
  const normal = Math.max(least, nearest);
  // A pane too narrow for a room at that size gets the smallest size there is.
  const scale = Math.floor(width / (TILE * normal)) >= SCENE_MIN_TILES ? normal : least;
  const tile = TILE * scale;
  return { scale, tile, widthTiles: Math.floor(width / tile) };
}

/** The largest size the office grows to on its own, in a wide pane. */
export const MAX_SCENE_SCALE = 2;
/**
 * From this pane width up the office is drawn larger, in step with the pane.
 * Narrower panes keep the side-pane size, which depends on the scene's width.
 */
export const GROW_FROM_WIDTH = 720;
/** The largest size the office can be zoomed to by hand. */
export const MAX_ZOOM = 3;

const EPS = 1e-6;
/** The smallest size there is: one device pixel per art pixel, and never under one layout pixel. */
const leastScale = (pixelRatio: number) => Math.ceil(pixelRatio - EPS) / pixelRatio;
const crispDown = (target: number, pixelRatio: number) => Math.floor(target * pixelRatio + EPS) / pixelRatio;
const sized = (scale: number, widthPx: number): SceneScale => {
  const tile = TILE * scale;
  return { scale, tile, widthTiles: Math.floor(Math.max(0, Math.floor(widthPx)) / tile) };
};

/**
 * The largest size at which a scene `sceneWidth` wide still holds a room of
 * `SCENE_MIN_TILES` across, so that nothing scrolls sideways; never under the
 * smallest size there is.
 */
export function fitScale(sceneWidth: number, pixelRatio = 2): number {
  return Math.max(leastScale(pixelRatio), crispDown(Math.max(0, Math.floor(sceneWidth)) / (TILE * SCENE_MIN_TILES), pixelRatio));
}

/**
 * The size the office is drawn at when nobody has zoomed it. It depends on
 * the pane alone, never on the office in it, so the office keeps its size as
 * rooms come and go. A pane narrower than `GROW_FROM_WIDTH` draws it at the
 * side-pane size, `sceneScale`; a wider one larger in step with its width, up
 * to `MAX_SCENE_SCALE`, at the crisp size at or below that.
 */
export function autoScale(paneWidth: number, pixelRatio = 2): number {
  const side = sceneScale(Number.MAX_SAFE_INTEGER, pixelRatio).scale;
  const width = Math.max(0, Math.floor(paneWidth));
  if (width < GROW_FROM_WIDTH) return side;
  return Math.max(side, crispDown(Math.min(MAX_SCENE_SCALE, (SCENE_SCALE * width) / GROW_FROM_WIDTH), pixelRatio));
}

/**
 * The size the office is drawn at in a pane `paneWidth` wide whose scene is
 * `sceneWidth` wide. `zoom` is the size picked by hand, or null for
 * `autoScale`; either way it is moved to a crisp size and brought down to what
 * the scene holds across.
 */
export function officeScale(paneWidth: number, sceneWidth: number, pixelRatio = 2, zoom: number | null = null): SceneScale {
  if (zoom === null) {
    // A side pane keeps exactly what it always had, the smallest size included.
    if (Math.floor(paneWidth) < GROW_FROM_WIDTH) return sceneScale(sceneWidth, pixelRatio);
    return sized(Math.min(autoScale(paneWidth, pixelRatio), fitScale(sceneWidth, pixelRatio)), sceneWidth);
  }
  const picked = Math.min(crispDown(MAX_ZOOM, pixelRatio), Math.max(leastScale(pixelRatio), crispScale(zoom, pixelRatio, "nearest")));
  return sized(Math.min(picked, fitScale(sceneWidth, pixelRatio)), sceneWidth);
}

/**
 * One step of zooming by hand from `current`: a device pixel more or less per
 * art pixel. Null when there is no step that way: at the smallest size, at
 * `MAX_ZOOM`, or past what the scene holds across.
 */
export function zoomStep(current: number, direction: 1 | -1, sceneWidth: number, pixelRatio = 2): number | null {
  const next = (Math.round(current * pixelRatio) + direction) / pixelRatio;
  const most = Math.min(crispDown(MAX_ZOOM, pixelRatio) + EPS, fitScale(sceneWidth, pixelRatio) + EPS);
  if (next < leastScale(pixelRatio) - EPS || next > most) return null;
  return next;
}

/** Padding that brings a `size` px target up to the 44 px minimum. */
export function touchSlop(size: number): number {
  return Math.max(0, Math.ceil((MIN_TOUCH - size) / 2));
}

/** Layout pixels moved to the nearest device pixel, for offsets that are not whole tiles. */
export const snapToDevice = (value: number) => deviceSnap(value);

// ─────────────────────────────────────────────────────────────────────────────
// Walking
// ─────────────────────────────────────────────────────────────────────────────

export type Heading = "up" | "down" | "left" | "right";

export interface Leg {
  from: Point;
  to: Point;
  heading: Heading;
  durationMs: number;
  /** The row to stack the walker on for this leg: the lower end, so it passes in front of who it walks past. */
  row: number;
}

/** A walking pace: just under four tiles a second. */
export const WALK_MS_PER_TILE = 260;
/** Past this a walk across a very tall room is hurried, evenly, to end here. */
export const MAX_WALK_MS = 9_000;

/** Somewhere a character can be, and the free row it leaves or arrives by. */
export interface Place {
  at: Point;
  /** A row nothing stands on, next to `at`: the aisle under a desk, the row in front of the pantry wall, the walkway. */
  aisleY: number;
}

function legsThrough(corners: readonly Point[], msPerTile: number): Leg[] {
  const legs: Leg[] = [];
  for (let index = 1; index < corners.length; index += 1) {
    const start = corners[index - 1] as Point;
    const end = corners[index] as Point;
    const distance = Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
    if (distance === 0) continue;
    const heading: Heading = end.x > start.x ? "right" : end.x < start.x ? "left" : end.y > start.y ? "down" : "up";
    legs.push({ from: start, to: end, heading, durationMs: distance * msPerTile, row: Math.max(start.y, end.y) });
  }
  return legs;
}

/**
 * A walk between two places as straight legs, at a constant pace. Nobody walks
 * through a desk: a walker steps to its aisle row, follows it to the room's
 * corridor (the free column inside the left wall), takes the corridor to the
 * destination's aisle row, and follows that to the destination. On the same
 * aisle the corridor is skipped, and one step sideways (out of the chair to
 * stand beside it) is taken directly.
 */
export function walkPath(from: Place, to: Place, corridorX: number): Leg[] {
  const a = from.at;
  const b = to.at;
  let corners: Point[];
  if (a.y === b.y && Math.abs(a.x - b.x) <= 1) corners = [a, b];
  else if (from.aisleY === to.aisleY) corners = [a, { x: a.x, y: from.aisleY }, { x: b.x, y: to.aisleY }, b];
  else {
    corners = [
      a,
      { x: a.x, y: from.aisleY },
      { x: corridorX, y: from.aisleY },
      { x: corridorX, y: to.aisleY },
      { x: b.x, y: to.aisleY },
      b,
    ];
  }
  const legs = legsThrough(corners, WALK_MS_PER_TILE);
  const total = legs.reduce((sum, leg) => sum + leg.durationMs, 0);
  if (total > MAX_WALK_MS) {
    for (const leg of legs) leg.durationMs = Math.round((leg.durationMs * MAX_WALK_MS) / total);
  }
  return legs;
}

/** Where a character belongs: in its chair, beside it, on a break (pantry, lounge, walkway), or out of the room. */
export type Spot = "seat" | "stand" | "lounge" | "out";

export interface Standing {
  spot: Spot;
  /**
   * Which place of that kind, in the room's own terms: the same before and
   * after the room moves, different when the agent picks another place (a
   * break that moves from the coffee machine to the sofa).
   */
  key: string;
  at: Point;
  /** Pixels per tile. */
  tile: number;
}

/**
 * How a character gets to where it now belongs.
 *
 * - `walk`: its spot changed, or it chose another place of the same kind. That
 *   is the agent's own doing (it started work, finished, went idle, moved on
 *   from the pantry to the sofa, closed, came back), so it walks.
 * - `enter`: it was not in the room a moment ago and the room was, so it walks
 *   in from the door.
 * - `snap`: the same spot is somewhere else, or the scale changed. That is the
 *   room moving (a reflow, a resize), not the character; it is placed.
 * - `stay`: nothing changed.
 *
 * A character that changes spot during a reflow walks from where its old spot
 * is in the new layout, so only the agent's own move is shown as a walk.
 */
export function moveKind(
  previous: Standing | null,
  next: Standing,
  roomWasHere: boolean,
): "stay" | "snap" | "walk" | "enter" {
  if (!previous) return roomWasHere && next.spot !== "out" ? "enter" : "snap";
  if (previous.tile !== next.tile) return "snap";
  if (previous.spot !== next.spot || previous.key !== next.key) return "walk";
  return previous.at.x === next.at.x && previous.at.y === next.at.y ? "stay" : "snap";
}

const SPOT: Record<Presence["activity"], Spot> = {
  typing: "seat",
  stuck: "seat",
  asleep: "seat",
  asking: "stand",
  done: "stand",
  wandering: "lounge",
  gathering: "lounge",
  visiting: "lounge",
  away: "out",
};

/**
 * Which frame of what it is doing a character shows on the scene's `beat`
 * (one every 280 ms). Frame 0 is the rest pose, held most of the time: a sip
 * now and then, a stretch now and then, a slow nod. Two people talking take
 * turns: `seed` is even for one and odd for the other.
 */
export function actFrame(act: Act, beat: number, seed: number): 0 | 1 {
  switch (act) {
    case "drink":
      return (beat + seed * 3) % 10 < 2 ? 1 : 0;
    case "stretch":
      return (beat + seed * 5) % 14 < 4 ? 1 : 0;
    case "talk":
      return ((beat >> 1) + seed) % 2 === 0 ? 1 : 0;
    case "doze":
      return ((beat >> 2) + seed) % 2 === 0 ? 1 : 0;
    case "read":
      return 0;
  }
}

/** How many beats it takes each activity to come back to where it began, whatever the seed. */
const ACT_BEATS: Record<Act, number> = { drink: 10, stretch: 14, talk: 4, doze: 8, read: 1 };

/** One loop of an activity, a frame per beat: `actFrame` written out, for whoever animates it without a timer. */
export function actCycle(act: Act, seed: number): (0 | 1)[] {
  return Array.from({ length: ACT_BEATS[act] }, (_, beat) => actFrame(act, beat, seed));
}

/** The spot an activity is done at. */
export function spotOf(activity: Presence["activity"]): Spot {
  return SPOT[activity];
}

/** A number that is the agent's own, even or odd by which way it faces, so that two at a table alternate. */
function seedOf(agentId: string, facing: Presence["facing"]): number {
  let sum = 0;
  for (let index = 0; index < agentId.length; index += 1) sum += agentId.charCodeAt(index);
  return (sum & ~1) + (facing === "right" ? 0 : 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Who is dimmed, what a reader hears
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The agents a search and a state filter single out, or null when neither is
 * set. The office dims everyone else in place: filtering never moves a seat.
 */
export function highlighted(
  roots: readonly CrewNode[],
  filter: CrewState | "all",
  query: string,
  scopeName: (agent: PaseoAgent) => string | null,
): ReadonlySet<string> | null {
  if (filter === "all" && !query.trim()) return null;
  const out = new Set<string>();
  const walk = (node: CrewNode) => {
    if ((filter === "all" || node.state === filter) && matches(node.agent, query, scopeName(node.agent))) {
      out.add(node.agent.id);
    }
    for (const child of node.children) walk(child);
  };
  for (const root of roots) walk(root);
  return out;
}

/** Workspace ids of the rooms that intersect a vertical window, both in tiles. */
export function roomsInView(office: Office, top: number, bottom: number): string[] {
  return office.rooms
    .filter((room) => room.y < bottom && room.y + room.height > top)
    .map((room) => room.workspaceId);
}

/** Every node of a forest by agent id. */
export function indexNodes(roots: readonly CrewNode[]): Map<string, CrewNode> {
  const out = new Map<string, CrewNode>();
  const walk = (node: CrewNode) => {
    out.set(node.agent.id, node);
    for (const child of node.children) walk(child);
  };
  for (const root of roots) walk(root);
  return out;
}

/** What a screen reader hears for a character: what the pixels say. */
export function characterLabel(
  agent: PaseoAgent,
  state: CrewState,
  saying?: string | null,
  visiting = false,
): string {
  const botRole = botRoleOf(agent);
  const role = botRole === "routine" ? t("office.role.routine") : botRole === "delegated" ? t("office.role.delegated") : botRole === "primary" ? t("office.role.primary") : roleOf(agent);
  const parts = [visiting ? t("office.role.subagent") : null, displayTitle(agent), role, crewStateLabel(state)];
  if (saying) parts.push(saying);
  return parts.filter(Boolean).join(t("office.a11y.join"));
}

/** The sprite catalogue's role for an agent: the bot's own chats stand out from its sub-agents.
 * Delegated chats（ask_bot 委派）不是 overseer/nexus——复用 visitor/子代理位（02 §3.10 office role）。 */
export function spriteRole(agent: PaseoAgent): CharacterRole {
  const botRole = botRoleOf(agent);
  if (botRole === "primary") return "overseer";
  if (botRole === "routine") return "nexus";
  const role = roleOf(agent)?.toLowerCase();
  return role === "overseer" || role === "nexus" || role === "meow" ? role : "agent";
}

// ─────────────────────────────────────────────────────────────────────────────
// The fixed drawing: rooms and the frame over them
// ─────────────────────────────────────────────────────────────────────────────

const HALF = TILE / 2;
/** The row of the wall face a room's top wall carries on with below its slab: plain panel. */
const PANEL_ROW = 4;
/** Art pixels of slab either side of the tile middle: a wall 4 wide. */
export const WALL_REACH = 2;
/** Art pixels of shadow a wall casts on the floor east of it and, in the hallway, south of it. */
export const WALL_SHADOW = 2;

const inRect = (x: number, y: number, rect: { x: number; y: number; width: number; height: number }) =>
  x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** A crew, as against an agent on its own: more than one desk. */
const isCrew = (pod: Room["pods"][number]) => pod.teams.reduce((sum, team) => sum + team.desks.length, 0) > 1;

const POD_FLOORS: readonly TileId[] = ["pod0", "pod1", "pod2", "pod3"];

/** What a room's drawing depends on: its shape and furniture, not where it stands. */
export function roomKey(room: Room): string {
  const zones = room.zones
    .map((zone) => `${zone.kind}@${zone.x - room.x},${zone.y - room.y},${zone.width}x${zone.height}:${zone.props.map((item) => `${item.id}@${item.x - room.x},${item.y - room.y}`).join(",")}`)
    .join(";");
  const wall = room.lounge.wall ? `${room.lounge.wall.x - room.x},${room.lounge.wall.y - room.y}+${room.lounge.wall.width}` : "";
  const pods = room.pods
    .filter(isCrew)
    .map((pod) => pod.teams.map((team) => `${team.area.x - room.x},${team.area.y - room.y},${team.area.width}x${team.area.height}`).join("+"))
    .join("/");
  return `room3:${room.width}x${room.height}:f${room.floorTop - room.y}:d${room.door.x - room.x}:w${wall}:${zones}:p${pods}`;
}

/**
 * A room's floor, wall face, pantry and lounge with their furniture, as one
 * image the size of the room's tiles. Only what is inside its walls is drawn:
 * the frame draws the walls over it. Rooms of one shape share the image.
 */
export function roomArt(room: Room): Bitmap {
  return drawn(roomKey(room), room.width * TILE, room.height * TILE, (out) => drawRoom(room, out));
}

let shadeTable: Uint8Array | null = null;
/** The slot a floor or face pixel takes in a wall's shadow. */
function shaded(value: number): number {
  if (!shadeTable) {
    shadeTable = new Uint8Array(256).map((_, index) => index);
    for (const [base] of SHADOW_OF) shadeTable[slotIndex(base)] = slotIndex(`${base}Shadow`);
  }
  return shadeTable[value]!;
}

function drawRoom(room: Room, out: Canvas): void {
  // Each team of a crew (a lead's people) has a floor of its own; an agent on its own sits on the plain floor.
  const teams = room.pods.filter(isCrew).flatMap((pod) => pod.teams);
  const floorAt = (x: number, y: number): TileId => {
    if (y < room.floorTop) return "wall";
    // The half wall the appliances, the shelves and the sofa stand against.
    if (room.lounge.wall && inRect(x, y, room.lounge.wall)) return "wall";
    const zone = room.zones.find((entry) => inRect(x, y, entry));
    if (zone) return zone.kind === "pantry" ? "kitchen" : "carpet";
    const team = teams.findIndex((entry) => inRect(x, y, entry.area));
    if (team >= 0) return POD_FLOORS[team % POD_FLOORS.length] as TileId;
    if (x === room.door.x && y === room.floorTop) return "doormat";
    return "floor";
  };
  // Inside a wall, past its slab, the floor carries on; the mat stays on its own tile.
  const innerAt = (x: number, y: number): TileId => {
    const id = floorAt(x, y);
    return id === "doormat" ? "floor" : id;
  };
  const right = room.x + room.width - 1;
  const bottom = room.y + room.height - 1;
  const width = out.width;
  for (let y = room.y; y <= bottom; y += 1) {
    for (let x = room.x; x <= right; x += 1) {
      // A wall tile's inner half carries on the tile inside it; under the top wall's slab that is the face.
      const inner = x === room.x || x === right || y === room.y || y === bottom;
      const at = { x: clamp(x, room.x + 1, right - 1), y: clamp(y, room.y + 1, bottom - 1) };
      const source = tile(inner ? innerAt(at.x, at.y) : floorAt(x, y)).pixels;
      const top = y === room.y;
      for (let ly = 0; ly < TILE; ly += 1) {
        const py = (y - room.y) * TILE + ly;
        if (py < HALF || py >= out.height - HALF) continue;
        const from = (top ? PANEL_ROW : ly) * TILE;
        for (let lx = 0; lx < TILE; lx += 1) {
          const px = (x - room.x) * TILE + lx;
          if (px < HALF || px >= width - HALF) continue;
          out.pixels[py * width + px] = source[from + lx]!;
        }
      }
    }
  }
  // The left wall's shadow, lit from the top left; the right wall's falls in the room next door.
  for (let py = HALF + WALL_REACH; py < out.height - HALF - WALL_REACH; py += 1) {
    for (let px = HALF + WALL_REACH; px < HALF + WALL_REACH + WALL_SHADOW; px += 1) {
      out.pixels[py * width + px] = shaded(out.pixels[py * width + px]!);
    }
  }
  // The door stands in the wall's face, at the head of the corridor.
  blit(out, door(room.floorTop - room.y - 1), (room.door.x - room.x) * TILE, TILE);
  const furniture = room.zones.flatMap((zone) => zone.props);
  // A rug lies flat: straight after the floor, under everything else.
  for (const item of [...furniture.filter((entry) => entry.id === "rug"), ...furniture.filter((entry) => entry.id !== "rug")]) {
    const bitmap = prop(item.id);
    // Furniture stands on the bottom centre of the tiles it covers.
    blit(
      out,
      bitmap,
      (item.x - room.x) * TILE + (PROPS[item.id].tilesWide * TILE) / 2 - bitmap.anchor.x,
      (item.y - room.y + 1) * TILE - bitmap.anchor.y,
    );
  }
}

/** What the frame depends on: where each room stands and the building's outline. */
export function frameKey(rooms: readonly Rect[], depth: readonly number[]): string {
  return `frame:${depth.join(".")}:${rooms.map((room) => `${room.x},${room.y},${room.width}x${room.height}`).join(";")}`;
}

const OUTSIDE = 0;
const HALLWAY = 1;

/**
 * The walls of the whole floor plan and the hallway between its rooms, as
 * one image drawn over the rooms. Clear inside every room but for its walls,
 * and clear outside the building. `depth[x]` is how far down column x goes.
 */
export function frameArt(rooms: readonly Rect[], depth: readonly number[]): Bitmap {
  const columns = depth.length;
  const rows = Math.max(0, ...depth);
  return drawn(frameKey(rooms, depth), columns * TILE, rows * TILE, (out) => drawFrame(out, rooms, depth));
}

function drawFrame(out: Canvas, rooms: readonly Rect[], depth: readonly number[]): void {
  const columns = depth.length;
  const rows = Math.max(0, ...depth);
  // Areas change only on tile middles: cell (i, j) runs from the middle of tile (i, j) to the middle of
  // tile (i + 1, j + 1), and is outside, hallway, or one room. Cells start one before the first tile.
  const cellsWide = columns + 1;
  const cells = new Int32Array(cellsWide * (rows + 1));
  const inBuilding = (x: number, y: number) => x >= 0 && x < columns && y >= 0 && y < (depth[x] as number);
  for (let j = -1; j < rows; j += 1) {
    for (let i = -1; i < columns; i += 1) {
      const hall = inBuilding(i, j) && inBuilding(i + 1, j) && inBuilding(i, j + 1) && inBuilding(i + 1, j + 1);
      cells[(j + 1) * cellsWide + i + 1] = hall ? HALLWAY : OUTSIDE;
    }
  }
  rooms.forEach((room, index) => {
    for (let j = room.y; j < room.y + room.height - 1; j += 1) {
      for (let i = room.x; i < room.x + room.width - 1; i += 1) cells[(j + 1) * cellsWide + i + 1] = 2 + index;
    }
  });
  const area = (x: number, y: number) => {
    const i = Math.floor((x - HALF) / TILE) + 1;
    const j = Math.floor((y - HALF) / TILE) + 1;
    return i < 0 || j < 0 || i >= cellsWide || j > rows ? OUTSIDE : (cells[j * cellsWide + i] as number);
  };
  const reach = WALL_REACH;
  // On the slab: within `reach` of an edge between two areas. A slab is narrower than a cell, so the
  // corners of the square around a pixel are enough to tell.
  const slab = (x: number, y: number) => {
    const here = area(x - reach, y - reach);
    return area(x + reach, y - reach) !== here || area(x - reach, y + reach) !== here || area(x + reach, y + reach) !== here;
  };
  const rim = (x: number, y: number) =>
    slab(x, y) && !(slab(x, y - 1) && slab(x, y + 1) && slab(x - 1, y) && slab(x + 1, y));
  // In a slab's shadow: just east of it, or just south of it.
  const shadowed = (x: number, y: number) => {
    for (let k = 1; k <= WALL_SHADOW; k += 1) if (slab(x - k, y) || slab(x, y - k)) return true;
    return false;
  };
  const [outline, fill, light, shade] = (["outline", "partition", "partitionLight", "partitionShade"] as const).map(
    slotIndex,
  ) as [number, number, number, number];
  const hallway = tile("floorAlt").pixels;
  const { width, height, pixels } = out;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let value = 0;
      if (slab(x, y)) {
        if (rim(x, y)) value = outline;
        // Lit from the top left.
        else if (rim(x, y - 1) || rim(x - 1, y)) value = light;
        else if (rim(x, y + 1) || rim(x + 1, y)) value = shade;
        else value = fill;
      } else if (area(x, y) === HALLWAY) {
        value = hallway[(y % TILE) * TILE + (x % TILE)]!;
        if (shadowed(x, y)) value = shaded(value);
      }
      pixels[y * width + x] = value;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Sprites
// ─────────────────────────────────────────────────────────────────────────────

/** Layout pixels per art pixel. The scene picks a tile size that keeps this crisp on the device. */
const artScale = (tileSize: number) => tileSize / ART_TILE;

/**
 * How long each frame of a loop shows, in milliseconds. A loop costs a repaint
 * per change of frame and nothing else, so these are as slow as still reads:
 * a screen that is busy, a plate that bobs, a sleeper's Zs.
 */
export const FRAME_MS = {
  /** A walking step, and half of it is not a step. */
  walk: 140,
  /** Typing, and the beat activities are counted in. */
  beat: 280,
  /** A working screen scrolls a line. */
  screen: 320,
  readyBob: 800,
  zzz: 900,
  icon: { "needs-input": 140, failed: 1000, working: 320, ready: 320, idle: 800, closed: 1000 },
} as const;

const WALK: Cycle = loopOf(CHARACTER_FRAMES.walk, FRAME_MS.walk);
const TYPE: Cycle = loopOf(CHARACTER_FRAMES.sit, FRAME_MS.beat);

/** A loop drawn from its strip with its anchor at (`x`, `y`); the still when there is nothing to play. */
function Loop({
  theme,
  animation,
  scale,
  cycle,
  paused,
  x,
  y,
}: {
  theme: PluginTheme;
  animation: Animation;
  scale: number;
  cycle: Cycle | null;
  paused: boolean;
  x: number;
  y: number;
}) {
  const palette = officePalette(theme);
  const at = anchored(animation.still, scale, x, y);
  // A cycle may count frames past the strip's end, as a frame number always could: it wraps.
  const played = useMemo(
    () => (cycle ? { frames: cycle.frames.map((frame) => frame % animation.frames), beatMs: cycle.beatMs } : null),
    [cycle, animation.frames],
  );
  if (!played || animation.frames === 1 || played.frames.every((frame) => frame === played.frames[0])) {
    return <Sprite sprite={animation.still} palette={palette} scale={scale} style={at} />;
  }
  return (
    <Strip
      count={animation.frames}
      width={animation.frameWidth * scale}
      height={animation.frameHeight * scale}
      cycle={played}
      paused={paused}
      style={at}
    >
      <Sprite sprite={animation.strip} palette={palette} scale={scale} />
    </Strip>
  );
}

const StateIcon = memo(function StateIcon({
  theme,
  state,
  still = false,
}: {
  theme: PluginTheme;
  state: CrewState;
  /** Reduced motion: the first frame. */
  still?: boolean;
}) {
  const animation = stateIcon(state);
  const scale = animation.frameWidth === 0 ? 1 : deviceCrispScale(16 / animation.frameWidth);
  const cycle = useMemo(() => (still ? null : loopOf(animation.frames, FRAME_MS.icon[state])), [still, animation.frames, state]);
  return (
    <View accessible={false} style={{ width: animation.frameWidth * scale, height: animation.frameHeight * scale }}>
      <Loop
        theme={theme}
        animation={animation}
        scale={scale}
        cycle={cycle}
        paused={false}
        x={animation.anchor.x * scale}
        y={animation.anchor.y * scale}
      />
    </View>
  );
});

/**
 * A scene pose: what a character is doing, in the scene's own words. The
 * catalogue's `CharacterPose` is what is drawn; `poseOf` translates.
 */
type ScenePose =
  /** Seated, hands on the keyboard. */
  | "type"
  /** Seated, still. */
  | "sit"
  /** Seated, head down. */
  | "sleep"
  /** On its feet, still. */
  | "stand"
  /** Mid-step. */
  | "walk"
  | "drink"
  | "talk"
  | "stretch"
  | "doze";

/** A character sprite box: `tile` wide, one and a half tall, feet on the bottom. */
const CharacterSprite = memo(function CharacterSprite({
  theme,
  tile: tilePx,
  agentId,
  role,
  pose: wanted,
  heading,
  cycle = null,
  paused = false,
  carry = null,
  lift = 0,
}: {
  theme: PluginTheme;
  tile: number;
  agentId: string;
  role: CharacterRole;
  pose: ScenePose;
  heading: Heading;
  /** Which frame of the pose shows on each beat; null for the still. */
  cycle?: Cycle | null;
  /** Held where it is: its room is out of view. */
  paused?: boolean;
  carry?: "cup" | "book" | null;
  /** Art pixels to raise it, so a sitter rests on a seat. */
  lift?: number;
}) {
  const scale = artScale(tilePx);
  const animation = characterAnimation({ role, look: lookFor(agentId), ...poseOf(wanted, heading), carry });
  return (
    <View style={{ width: tilePx, height: tilePx * CHARACTER_HEIGHT }}>
      <Loop theme={theme} animation={animation} scale={scale} cycle={cycle} paused={paused} x={tilePx / 2} y={tilePx * CHARACTER_HEIGHT - lift * scale} />
    </View>
  );
});

function poseOf(wanted: ScenePose, heading: Heading): { pose: CharacterPose; facing: Facing } {
  switch (wanted) {
    case "type":
      return { pose: "sit", facing: "up" };
    case "sit":
      return { pose: "sit", facing: heading === "up" ? "up" : "down" };
    case "sleep":
      return { pose: "sleep", facing: "up" };
    case "stand":
      return { pose: "idle", facing: heading };
    case "walk":
      return { pose: "walk", facing: heading };
    case "drink":
    case "talk":
      // Drawn from the front and the sides; seen from behind it just stands.
      return heading === "up" ? { pose: "idle", facing: "up" } : { pose: wanted, facing: heading };
    case "stretch":
      return { pose: "stretch", facing: heading === "up" ? "up" : "down" };
    case "doze":
      return { pose: "doze", facing: "down" };
  }
}

// What is finished bobs gently until it is read; a sleeper's Zs drift; the rest hold still.
const EMOTE: Record<Emote, EmoteId> = { question: "question", alert: "fail", check: "readyBob", zzz: "zzz" };
const EMOTE_MS: Partial<Record<Emote, number>> = { check: FRAME_MS.readyBob, zzz: FRAME_MS.zzz };

const EmoteSprite = memo(function EmoteSprite({
  theme,
  tile: tilePx,
  kind,
  still = false,
  paused = false,
}: {
  theme: PluginTheme;
  tile: number;
  kind: Emote;
  still?: boolean;
  paused?: boolean;
}) {
  const scale = artScale(tilePx);
  const animation = emoteAnimation(EMOTE[kind]);
  const ms = EMOTE_MS[kind];
  const cycle = useMemo(() => (still || ms === undefined ? null : loopOf(animation.frames, ms)), [still, ms, animation.frames]);
  return (
    <View style={{ width: tilePx, height: tilePx }}>
      <Loop theme={theme} animation={animation} scale={scale} cycle={cycle} paused={paused} x={tilePx / 2} y={tilePx} />
    </View>
  );
});

const SCREEN = { on: "lit", off: "off", error: "error" } as const;

/** A desk two tiles wide; its monitor rises above the box. With `busy`, a lit screen scrolls. */
const DeskSprite = memo(function DeskSprite({
  theme,
  tile: tilePx,
  screen,
  busy = false,
  paused = false,
}: {
  theme: PluginTheme;
  tile: number;
  screen: "on" | "off" | "error";
  busy?: boolean;
  paused?: boolean;
}) {
  const scale = artScale(tilePx);
  const animation = deskAnimation(SCREEN[screen] as ScreenState);
  const cycle = useMemo(() => (busy ? loopOf(animation.frames, FRAME_MS.screen) : null), [busy, animation.frames]);
  return (
    <View style={{ width: tilePx * 2, height: tilePx }}>
      <Loop theme={theme} animation={animation} scale={scale} cycle={cycle} paused={paused} x={tilePx} y={tilePx} />
    </View>
  );
});

const ChairSprite = memo(function ChairSprite({ theme, tile: tilePx }: { theme: PluginTheme; tile: number }) {
  const scale = artScale(tilePx);
  const bitmap = prop("chair");
  return (
    <View style={{ width: tilePx, height: tilePx }}>
      <Sprite sprite={bitmap} palette={officePalette(theme)} scale={scale} style={anchored(bitmap, scale, tilePx / 2, tilePx)} />
    </View>
  );
});

/**
 * The filing cabinet a room keeps its closed chats in, one tile wide and
 * standing on the bottom of the box it is given, with the count on a plate
 * above it. Fuller drawers for more of them.
 */
const ArchiveSprite = memo(function ArchiveSprite({
  theme,
  tile: tilePx,
  count,
  label,
}: {
  theme: PluginTheme;
  tile: number;
  count: number;
  label: string;
}) {
  const scale = artScale(tilePx);
  const cabinet = prop("archive", { level: archiveLevel(count) });
  const plate = tag(label);
  const top = tilePx - cabinet.height * scale;
  return (
    <View style={{ width: tilePx, height: tilePx }}>
      <Sprite sprite={cabinet} palette={officePalette(theme)} scale={scale} style={anchored(cabinet, scale, tilePx / 2, tilePx)} />
      <Sprite sprite={plate} palette={officePalette(theme)} scale={scale} style={anchored(plate, scale, tilePx / 2, top - scale)} />
    </View>
  );
});

const RoomBackdrop = memo(function RoomBackdrop({ theme, tile: tilePx, room }: { theme: PluginTheme; tile: number; room: Room }) {
  // The layout is rebuilt on every directory update; the floor only when the room changes shape.
  const key = roomKey(room);
  const bitmap = useMemo(() => roomArt(room), [key]);
  return (
    <Sprite
      sprite={bitmap}
      palette={officePalette(theme)}
      scale={artScale(tilePx)}
      style={{ position: "absolute", left: room.x * tilePx, top: room.y * tilePx }}
    />
  );
});

const FrameBackdrop = memo(function FrameBackdrop({
  theme,
  tile: tilePx,
  rooms,
  depth,
}: {
  theme: PluginTheme;
  tile: number;
  rooms: readonly Rect[];
  depth: readonly number[];
}) {
  // The layout is rebuilt on every directory update; the frame only when a room moves or changes shape.
  const key = frameKey(rooms, depth);
  const bitmap = useMemo(() => frameArt(rooms, depth), [key]);
  return (
    <Sprite sprite={bitmap} palette={officePalette(theme)} scale={artScale(tilePx)} style={{ position: "absolute", left: 0, top: 0 }} />
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Plates: approval metadata over a head. React Native Text, never the pixel font.
// ─────────────────────────────────────────────────────────────────────────────

const PLATE_FONT = 10;
/** The widest an approval plate is drawn at, in layout pixels. */
const PLATE_MAX_WIDTH = 220;
/** Layout pixels per CJK glyph; narrow letters take a smaller share. */
const PLATE_WIDE_GLYPH = 0.2;

/**
 * How wide a plate of this text is drawn, estimated before layout: the plate
 * clamps itself in the office without a measure pass. Latin letters take
 * roughly half a CJK glyph's width, digits a little more.
 */
export function plateWidth(text: string): number {
  let width = 10;
  for (const glyph of text) {
    const code = glyph.codePointAt(0) ?? 0;
    width += code > 0x2e80 ? PLATE_FONT + PLATE_WIDE_GLYPH * PLATE_FONT : PLATE_FONT * 0.62;
  }
  return Math.min(PLATE_MAX_WIDTH, Math.ceil(width));
}

/**
 * How a plate follows a walking character without leaving the office: its
 * left edge as a function of the character's x, and its top as a function of
 * the character's y, each a slope-one line clamped at the office's edges.
 */
export interface Track {
  inputRange: [number, number];
  outputRange: [number, number];
}

export function bubbleTrack(
  plateWidthPx: number,
  plateHeightPx: number,
  tilePx: number,
  officeWidthPx: number,
  /** How far above the head the plate's tail ends, in pixels: room for what must stay in view. */
  clearPx = 0,
): { x: Track & { fixed: number | null }; y: Track } {
  const min = 2;
  const max = officeWidthPx - plateWidthPx - 2;
  // left = x + tile / 2 - width / 2, held within [min, max].
  const shift = tilePx / 2 - plateWidthPx / 2;
  const lift = (CHARACTER_HEIGHT - 1) * tilePx + plateHeightPx + Math.max(2, clearPx);
  return {
    x: { inputRange: [min - shift, Math.max(min, max) - shift + (max <= min ? 1 : 0)], outputRange: [min, Math.max(min, max) + (max <= min ? 1 : 0)], fixed: max <= min ? min : null },
    // top = y - lift, never above the office.
    y: { inputRange: [lift, lift + 1], outputRange: [0, 1] },
  };
}

/** The same track for a follower that is moved piece by piece. */
export function bubbleFollow(track: ReturnType<typeof bubbleTrack>): {
  place: (at: Point) => Point;
  knotsX: number[];
  knotsY: number[];
} {
  const { x, y } = track;
  return {
    place: (at) => ({
      x: x.fixed ?? Math.min(x.outputRange[1], Math.max(x.outputRange[0], at.x - x.inputRange[0] + x.outputRange[0])),
      y: Math.max(y.outputRange[0], at.y - y.inputRange[0] + y.outputRange[0]),
    }),
    knotsX: x.fixed === null ? [...x.inputRange] : [],
    knotsY: [y.inputRange[0]],
  };
}

/**
 * How far above its speaker's head a plate floats, in tiles. At a desk it
 * clears the monitor, so the screen's state and the emote beside the head stay
 * in view; away from one it clears the emote over the head, if there is one.
 */
export function bubbleClearance(spot: Spot, hasEmote: boolean): number {
  if (spot === "seat" || spot === "stand") return 1.25;
  return hasEmote ? 0.8 : 0.1;
}

/**
 * The approval plate: the only bubble an office shows. It carries approval
 * metadata — a count and the kinds pending — and nothing of what anybody
 * said; the words are React Native `Text` in the theme's own colours.
 */
const ApprovalPlate = memo(function ApprovalPlate({
  theme,
  tile: tilePx,
  bubble,
  motion,
  home,
  clearPx,
  officeWidth,
  still,
}: {
  theme: PluginTheme;
  tile: number;
  bubble: BotBubble;
  /** The speaker's position, so the plate walks with it. */
  motion: Motion;
  /** The speaker's tile at rest. */
  home: Point;
  /** How far above the head the plate floats, in pixels. */
  clearPx: number;
  officeWidth: number;
  still: boolean;
}) {
  const { colors } = theme;
  const width = plateWidth(bubble.text);
  const height = PLATE_FONT * 1.6 + 6;
  const follow = useMemo(
    () => bubbleFollow(bubbleTrack(width, height, tilePx, officeWidth, clearPx)),
    [width, height, tilePx, officeWidth, clearPx],
  );
  const move = useFollow(motion, follow.place, follow.knotsX, follow.knotsY);
  // Where the speaker's head is under the plate once the plate has been kept inside the office.
  const centre = (home.x + 0.5) * tilePx;
  const left = Math.min(Math.max(2, centre - width / 2), Math.max(2, officeWidth - width - 2));
  return (
    <Mover
      move={move}
      pointerEvents="none"
      // The plate repeats what the speaker's own label says; `importantForAccessibility`
      // is the Android half, this the iOS half of the same hiding.
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ position: "absolute", left: 0, top: 0, width, height, zIndex: ABOVE_ROOM + 1 }}
    >
      <FadeIn ms={160} still={still}>
        <View
          style={{
            flex: 1,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: colors.statusWarning,
            backgroundColor: colors.surface0,
            paddingHorizontal: 5,
            justifyContent: "center",
          }}
        >
          <Text numberOfLines={1} style={{ color: colors.statusWarning, fontSize: PLATE_FONT, fontWeight: "600" }}>
            {bubble.text}
          </Text>
        </View>
      </FadeIn>
    </Mover>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Characters
// ─────────────────────────────────────────────────────────────────────────────

type Places = Record<Spot, Place>;

const POSE: Record<Presence["activity"], ScenePose> = {
  typing: "type",
  asking: "stand",
  stuck: "sit",
  done: "stand",
  wandering: "stand",
  gathering: "stand",
  asleep: "sleep",
  away: "sit",
  visiting: "stand",
};

interface CharacterProps {
  theme: PluginTheme;
  tile: number;
  agent: PaseoAgent;
  presence: Presence;
  /** Where each spot is for this character in the current layout. */
  places: Places;
  /** Changes when any of `places` does. */
  placesKey: string;
  /** Which break place the lounge spot is, in the room's own terms. */
  breakKey: string;
  /** Which desk is its own. It changes when a teammate ahead of it closes: then it walks one desk up. */
  seatKey: string;
  /** The free column it takes between rows. */
  corridorX: number;
  /** Its room was already drawn when it appeared: it walks in from the door. */
  enter: boolean;
  /** It is no longer in the office: it walks out and reports back. */
  leaving: boolean;
  /** The character's position in pixels, shared with whatever follows it. */
  motion: Motion;
  visiting: boolean;
  saying: string | null;
  selected: boolean;
  dimmed: boolean;
  still: boolean;
  /** Its room is scrolled out of view: it still goes where it belongs, but its frames rest. */
  unseen: boolean;
  onPress: (agentId: string) => void;
  onGone: (agentId: string) => void;
  /** It is closed and has walked out of the door: its desk can go to somebody else. */
  onLeft: (agentId: string) => void;
}

/**
 * A character belongs at a spot: its chair, beside it, the lounge, or out of
 * the room. When its spot changes it walks there along the aisle and the
 * corridor; when the same spot is somewhere else the room moved, and it is
 * placed. Under reduced motion it is always placed. A leg of a walk is handed
 * to the platform whole, and so is each loop of frames, as a strip: a walking
 * character costs a render per leg and one that types costs none.
 */
const Character = memo(
  function Character({
    theme,
    tile: tilePx,
    agent,
    presence,
    places,
    placesKey,
    breakKey,
    seatKey,
    corridorX,
    enter,
    leaving,
    motion,
    visiting,
    saying,
    selected,
    dimmed,
    still: reduced,
    unseen,
    onPress,
    onGone,
    onLeft,
  }: CharacterProps) {
    const { activity } = presence;
    const spot: Spot = leaving ? "out" : spotOf(activity);
    const [walking, setWalking] = useState<Heading | null>(null);
    const [row, setRow] = useState(places[spot].at.y);
    // Whether it has reached "out"; until then a leaving character is still drawn.
    const [gone, setGone] = useState(spot === "out");

    const latest = useRef({ places, onGone, onLeft });
    latest.current = { places, onGone, onLeft };
    // Only how it first appears matters; afterwards its room is always "already there".
    const entered = useRef(enter).current;
    const reported = useRef(false);
    const standing = useRef<Standing | null>(null);
    // Its door only moves when the room does. Its desk moving within the room, or its break place, is
    // somebody's doing (a teammate closed, its break moved on), and that is walked.
    const fixedKey = `${places.out.at.x},${places.out.at.y}`;
    const layout = useRef(fixedKey);
    // The last corner it reached, and the clear row it leaves that corner by.
    const where = useRef<Place>(places[spot]);
    // The leg it was on when it was interrupted, so it finishes the stride before turning.
    const stride = useRef<{ leg: Leg; endsAt: number } | null>(null);

    useEffect(() => {
      const here = latest.current.places;
      const to = here[spot];
      const next: Standing = {
        spot,
        key: spot === "lounge" ? breakKey : spot === "out" ? "out" : seatKey,
        at: to.at,
        tile: tilePx,
      };
      const previous = standing.current;
      const kind = reduced ? "snap" : moveKind(previous, next, entered);
      const reflowed = layout.current !== fixedKey;
      standing.current = next;
      layout.current = fixedKey;
      let cancelled = false;
      // The guard is load-bearing: the client tsconfig has no node types, and
      // React Native's global `clearTimeout` takes a bare number handle.
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unpainted = () => {};
      const place = (at: Point) => motion.set(restingAt({ x: at.x * tilePx, y: at.y * tilePx }, Date.now()));

      // `placed`: it was put somewhere a moment ago, and that has to be on screen before it can leave from there.
      const run = (legs: Leg[], done: () => void, placed: boolean) => {
        const step = (index: number) => {
          if (cancelled) return;
          const leg = legs[index];
          if (!leg) {
            stride.current = null;
            done();
            return;
          }
          setWalking(leg.heading);
          setRow(leg.row);
          const now = Date.now();
          stride.current = { leg, endsAt: now + leg.durationMs };
          motion.set({
            from: glideAt(motion.get(), now),
            to: { x: leg.to.x * tilePx, y: leg.to.y * tilePx },
            ms: leg.durationMs,
            at: now,
          });
          timer = setTimeout(() => {
            where.current = { at: leg.to, aisleY: leg.to.y };
            step(index + 1);
          }, leg.durationMs);
        };
        if (placed) unpainted = afterPaint(() => step(0));
        else step(0);
      };

      const arrive = () => {
        where.current = to;
        setWalking(null);
        setRow(to.at.y);
        setGone(spot === "out");
        if (leaving) latest.current.onGone(agent.id);
        // That it has left its desk is told once, however often it arrives at the door afterwards.
        else if (spot !== "out") reported.current = false;
        else if (!reported.current) {
          reported.current = true;
          latest.current.onLeft(agent.id);
        }
      };

      if (kind === "snap") {
        stride.current = null;
        place(to.at);
        arrive();
      } else {
        setGone(false);
        const legs: Leg[] = [];
        let placed = false;
        if (kind === "enter") {
          where.current = here.out;
          place(here.out.at);
          placed = true;
        } else if (reflowed && previous) {
          // The room moved while it changes spot: start from where its old spot is now.
          stride.current = null;
          where.current = here[previous.spot];
          place(where.current.at);
          placed = true;
        } else if (stride.current) {
          const { leg, endsAt } = stride.current;
          legs.push({ ...leg, durationMs: Math.max(60, endsAt - Date.now()) });
          // A stride that ends where it used to be (in its chair, on the sofa) leaves by that place's own way out.
          const old = previous ? here[previous.spot] : null;
          const back = old !== null && old.at.x === leg.to.x && old.at.y === leg.to.y;
          where.current = back ? old : { at: leg.to, aisleY: leg.to.y };
        }
        legs.push(...walkPath(where.current, to, corridorX));
        run(legs, arrive, placed);
      }
      return () => {
        cancelled = true;
        if (timer !== null) clearTimeout(timer);
        unpainted();
      };
      // `places` is read through `placesKey`.
    }, [agent.id, breakKey, corridorX, entered, leaving, placesKey, motion, reduced, seatKey, spot, tilePx]);

    const act = walking ? null : presence.act;
    const pose: ScenePose = walking
      ? "walk"
      : act && act !== "read"
        ? act
        : presence.lounging
          ? "sit"
          : POSE[activity];
    // People across a table take turns: whoever faces right speaks on the even beats.
    const seed = seedOf(agent.id, presence.facing);
    const cycle = useMemo<Cycle | null>(
      () =>
        reduced
          ? null
          : walking
            ? WALK
            : pose === "type"
              ? TYPE
              : act && act !== "read"
                ? { frames: actCycle(act, seed), beatMs: FRAME_MS.beat }
                : null,
      [reduced, walking !== null, pose, act, seed],
    );
    const move = useMotion(motion);
    const height = tilePx * CHARACTER_HEIGHT;
    // The pressable itself is at least 44 px each way: a visitor or a wanderer has no desk cell behind it.
    const padX = touchSlop(tilePx);
    const padTop = Math.max(0, MIN_TOUCH - height);
    const hidden = gone && walking === null;
    return (
      <Mover
        move={move}
        pointerEvents={hidden || leaving ? "none" : "auto"}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: tilePx,
          height: tilePx,
          opacity: hidden ? 0 : dimmed ? DIMMED : 1,
          zIndex: row,
        }}
      >
        <Pressable
          accessible={!hidden && !leaving}
          accessibilityRole="button"
          accessibilityLabel={characterLabel(agent, presence.state, saying, visiting)}
          accessibilityState={{ selected }}
          onPress={() => onPress(agent.id)}
          style={{
            position: "absolute",
            left: -padX,
            bottom: 0,
            width: tilePx + 2 * padX,
            height: height + padTop,
            paddingHorizontal: padX,
            paddingTop: padTop,
          }}
        >
          <CharacterSprite
            theme={theme}
            tile={tilePx}
            agentId={agent.id}
            role={spriteRole(agent)}
            pose={pose}
            heading={walking ?? presence.facing}
            cycle={cycle}
            paused={unseen}
            carry={presence.carry}
            lift={walking ? 0 : presence.lift}
          />
        </Pressable>
        {visiting ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: tilePx,
              alignSelf: "center",
              paddingHorizontal: 3,
              borderRadius: 3,
              borderWidth: selected ? 1 : 0,
              borderColor: theme.colors.accent,
              backgroundColor: theme.colors.surface0,
            }}
          >
            <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 7, lineHeight: 9 }}>
              {t("office.role.subagent")}
            </Text>
          </View>
        ) : null}
        {presence.emote && walking === null && !hidden ? (
          <View
            pointerEvents="none"
            // At the desk the emote sits to the right of the head, clear of the monitor.
            style={{ position: "absolute", left: spot === "seat" || spot === "stand" ? (tilePx * 9) / 16 : 0, bottom: height - tilePx / 8 }}
          >
            <EmoteSprite theme={theme} tile={tilePx} kind={presence.emote} still={reduced} paused={unseen} />
          </View>
        ) : null}
      </Mover>
    );
  },
  (before, after) =>
    before.theme === after.theme &&
    before.tile === after.tile &&
    before.agent === after.agent &&
    before.placesKey === after.placesKey &&
    before.breakKey === after.breakKey &&
    before.seatKey === after.seatKey &&
    before.corridorX === after.corridorX &&
    before.leaving === after.leaving &&
    before.motion === after.motion &&
    before.visiting === after.visiting &&
    before.saying === after.saying &&
    before.selected === after.selected &&
    before.dimmed === after.dimmed &&
    before.still === after.still &&
    before.unseen === after.unseen &&
    before.onPress === after.onPress &&
    before.presence.activity === after.presence.activity &&
    before.presence.state === after.presence.state &&
    before.presence.emote === after.presence.emote &&
    before.presence.facing === after.presence.facing &&
    before.presence.lounging === after.presence.lounging &&
    before.presence.act === after.presence.act &&
    before.presence.carry === after.presence.carry &&
    before.presence.lift === after.presence.lift &&
    before.presence.seated === after.presence.seated,
);

// ─────────────────────────────────────────────────────────────────────────────
// Desks
// ─────────────────────────────────────────────────────────────────────────────

interface DeskProps {
  theme: PluginTheme;
  tile: number;
  node: CrewNode;
  desk: Desk;
  presence: Presence | undefined;
  selected: boolean;
  dimmed: boolean;
  /** Reduced motion: the screen holds still. */
  still: boolean;
  /** Its room is out of view: the screen holds where it is. */
  unseen: boolean;
  /** The agent's tail ends in unread output: the desk keeps an envelope. */
  unread: boolean;
  /** 该桌 agent 所属 bot 的例行道具状态（方案 A）；null=无信号，保持既有呼吸点。 */
  routineProp: RoutinePropState | null;
  onPress: (agentId: string) => void;
}

/** 例行道具档位的颜色：done 绿 / failed 警示-危险两档 / circuit 灰 / disabled 灰。 */
export function routinePropColor(theme: PluginTheme, prop: RoutinePropState): string {
  switch (prop) {
    case "ok":
      return theme.colors.statusSuccess;
    case "soft-failed":
      return theme.colors.statusWarning;
    case "hard-failed":
      return theme.colors.statusDanger;
    case "circuit":
    case "off":
      return theme.colors.foregroundMuted;
  }
}

/** 例行道具档位的读屏文案；与 office.a11y.join 拼在桌位标签后。 */
function routinePropA11y(state: RoutinePropState): string {
  switch (state) {
    case "ok":
      return t("office.routine.prop.ok.a11y");
    case "soft-failed":
      return t("office.routine.prop.soft.a11y");
    case "hard-failed":
      return t("office.routine.prop.hard.a11y");
    case "circuit":
      return t("office.routine.prop.circuit.a11y");
    case "off":
      return t("office.routine.prop.off.a11y");
  }
}

/**
 * The desk cell is the large target: two tiles by three, 64 by 96 px at 2×.
 * Its pressable is padded out sideways to 44 px by layout, the way the
 * character and the cabinet are, with the drawn cell kept at the desk rect
 * inside it. It speaks for the agent only when no character is there to do so
 * (closed, or not yet present): one that wanders or gathers speaks from the
 * lounge itself, so the desk stays quiet behind it. A routine is never a
 * character of its own: it shows as the routine chat's desk state, and as an
 * envelope while its output is unread.
 */
const DeskCell = memo(function DeskCell({
  theme,
  tile: tilePx,
  node,
  desk,
  presence,
  selected,
  dimmed,
  still,
  unseen,
  unread,
  routineProp,
  onPress,
}: DeskProps) {
  const { agent, state } = node;
  const vacant = !presence?.visible;
  const speaks = vacant;
  const screen = state === "failed" ? "error" : presence?.screenOn ? "on" : "off";
  const palette = officePalette(theme);
  const scale = artScale(tilePx);
  const envelope = unread ? prop("envelope") : null;
  const cellHeight = (desk.aisleY - desk.cell.y + 1) * tilePx;
  const padX = touchSlop(DESK_WIDTH * tilePx);
  return (
    <Pressable
      accessible={speaks}
      accessibilityRole="button"
      accessibilityLabel={
        speaks
          ? (unread
              ? fmt(t("office.desk.vacant.unread.a11y"), { label: characterLabel(agent, state) })
              : fmt(t("office.desk.vacant.a11y"), { label: characterLabel(agent, state) })) +
            (routineProp === null ? "" : t("office.a11y.join") + routinePropA11y(routineProp))
          : undefined
      }
      accessibilityState={{ selected }}
      onPress={() => onPress(agent.id)}
      style={{
        position: "absolute",
        left: desk.cell.x * tilePx - padX,
        top: desk.cell.y * tilePx,
        width: DESK_WIDTH * tilePx + 2 * padX,
        height: cellHeight,
        opacity: dimmed ? DIMMED : vacant ? 0.6 : 1,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: padX,
          top: 0,
          width: DESK_WIDTH * tilePx,
          height: cellHeight,
          borderRadius: tilePx / 4,
          borderWidth: selected ? Math.max(2, tilePx / 8) : 0,
          borderColor: theme.colors.accent,
          backgroundColor: selected ? theme.colors.surface2 : "transparent",
        }}
      >
        <View pointerEvents="none" style={{ position: "absolute", left: tilePx / 2, top: tilePx }}>
          <ChairSprite theme={theme} tile={tilePx} />
        </View>
        <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0 }}>
          {/* Only somebody working makes the screen move; a finished agent's stays lit and still, something to read. */}
          <DeskSprite theme={theme} tile={tilePx} screen={screen} busy={state === "working" && !still} paused={unseen} />
        </View>
        {/* The state in the theme's own status colour, for a reader who does not know the sprites yet. */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: tilePx / 4,
            top: tilePx / 4,
            width: Math.max(4, tilePx / 4),
            height: Math.max(4, tilePx / 4),
            borderRadius: tilePx / 8,
            backgroundColor: state === "closed" ? "transparent" : stateColor(theme, state),
            borderWidth: state === "closed" ? 1 : 0,
            borderColor: stateColor(theme, state),
          }}
        />
        {envelope ? (
          <View
            pointerEvents="none"
            style={{ position: "absolute", right: tilePx / 4, top: tilePx * 0.9 }}
          >
            <Sprite sprite={envelope} palette={palette} scale={scale} style={anchored(envelope, scale, envelope.width * scale / 2, envelope.height * scale)} />
          </View>
        ) : null}
        {routineProp !== null && routineProp !== "off" ? (
          // 例行档位点（方案 A）：桌位右上角，与既有状态点同尺寸；off 用 OFF 牌代替。
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              right: tilePx / 4,
              top: tilePx / 4,
              width: Math.max(4, tilePx / 4),
              height: Math.max(4, tilePx / 4),
              borderRadius: tilePx / 8,
              backgroundColor: routinePropColor(theme, routineProp),
              borderWidth: routineProp === "circuit" ? 1 : 0,
              borderColor: routinePropColor(theme, routineProp),
            }}
          />
        ) : null}
        {routineProp === "off" ? (
          // disabled OFF 牌：既有 tag 底座（零新 sprite 族），盖在桌位右上角。
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              right: tilePx / 4,
              top: tilePx / 4,
              borderRadius: 3,
              borderWidth: 1,
              borderColor: theme.colors.foregroundMuted,
              backgroundColor: theme.colors.surface0,
              paddingHorizontal: 3,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.min(10, tilePx * 0.28), fontWeight: "700" }}>
              {t("office.routine.offTag")}
            </Text>
          </View>
        ) : null}
        {routineProp === "circuit" ? (
          // 熔断盖布：灰纱盖过桌面与显示器，桌仍在、活已停（零新 sprite 族，底座 View）。
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              borderRadius: tilePx / 4,
              backgroundColor: theme.colors.surface0,
              opacity: 0.65,
              borderWidth: 1,
              borderColor: theme.colors.foregroundMuted,
            }}
          />
        ) : null}
        {vacant ? (
          // On the chair row, clear of the monitors of the desks in the next row.
          <View
            pointerEvents="none"
            style={{ position: "absolute", left: 0, right: 0, top: tilePx * 1.45, alignItems: "center" }}
          >
            <Text
              numberOfLines={1}
              style={{
                paddingHorizontal: 3,
                borderRadius: 3,
                overflow: "hidden",
                color: theme.colors.foregroundMuted,
                backgroundColor: theme.colors.surface0,
                fontSize: Math.min(11, tilePx * 0.3),
                lineHeight: Math.min(11, tilePx * 0.3) * 1.3,
              }}
            >
              {crewStateLabel(state)}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
  // A node is rebuilt whenever any agent changes; the desk is drawn again only when its own agent did.
},
(before, after) =>
  before.theme === after.theme &&
  before.tile === after.tile &&
  before.node.agent === after.node.agent &&
  before.node.state === after.node.state &&
  before.desk === after.desk &&
  before.presence === after.presence &&
  before.selected === after.selected &&
  before.dimmed === after.dimmed &&
  before.still === after.still &&
  before.unseen === after.unseen &&
  before.unread === after.unread &&
  before.routineProp === after.routineProp &&
  before.onPress === after.onPress,
);

/** The theme's own colour for a crew state. */
export function stateColor(theme: PluginTheme, state: CrewState): string {
  switch (state) {
    case "needs-input":
      return theme.colors.statusWarning;
    case "failed":
      return theme.colors.statusDanger;
    case "working":
      return theme.colors.accent;
    case "ready":
      return theme.colors.statusSuccess;
    case "idle":
    case "closed":
      return theme.colors.foregroundMuted;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Room furniture: the sign and the closed cabinet
// ─────────────────────────────────────────────────────────────────────────────

const RoomSign = memo(function RoomSign({
  theme,
  tile: tilePx,
  room,
  mail,
}: {
  theme: PluginTheme;
  tile: number;
  room: Room;
  mail: number;
}) {
  const { colors } = theme;
  const urgent = room.urgency === 0 ? colors.statusWarning : room.urgency === 1 ? colors.statusDanger : null;
  return (
    <View
      pointerEvents="none"
      accessible
      accessibilityRole="header"
      // What the plate and the cabinet show: who is in, and who has closed and left.
      accessibilityLabel={
        fmt(t("office.room.a11y"), { name: room.name, count: room.agentCount }) +
        (room.closed ? fmt(t("office.room.closedSuffix"), { count: room.closed.ids.length }) : "") +
        (mail > 0 ? fmt(t("office.room.mailSuffix"), { count: mail }) : "")
      }
      style={{
        position: "absolute",
        left: room.header.x * tilePx + 2,
        top: room.header.y * tilePx,
        maxWidth: room.header.width * tilePx - 4,
        // The plate hangs on the upper row of the wall; monitors rise into the lower one.
        height: Math.max(14, Math.min(tilePx, 18)),
        paddingHorizontal: 4,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface0,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      }}
    >
      {urgent ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: urgent }} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foreground, fontSize: 10, fontWeight: "600" }}>
        {room.name}
      </Text>
      <Text numberOfLines={1} style={{ flexShrink: 0, color: colors.foregroundMuted, fontSize: 10 }}>
        {room.agentCount}
      </Text>
      {mail > 0 ? <Text style={{ color: colors.accent, fontSize: 10 }}>{fmt(t("office.room.mailBadge"), { count: mail })}</Text> : null}
    </View>
  );
});

/**
 * A room's closed chats: they have no desk, only this cabinet against the top
 * wall. Pressing it opens the list, where what can still be done with each.
 */
const ClosedFixture = memo(function ClosedFixture({
  theme,
  tile: tilePx,
  room,
  matching,
  dimmed,
  onPress,
}: {
  theme: PluginTheme;
  tile: number;
  room: Room;
  /** How many of them a search or filter singles out; null when none is set. */
  matching: number | null;
  dimmed: boolean;
  onPress: (botId: string) => void;
}) {
  const closed = room.closed;
  if (!closed) return null;
  const count = closed.ids.length;
  const found = matching !== null && matching > 0;
  // The cabinet rises a tile above its own. The pressable covers both and is padded out to 44 px each
  // way by layout, not by hitSlop, which the web does not promise to honour.
  const padX = touchSlop(tilePx);
  const padTop = Math.max(0, MIN_TOUCH - 2 * tilePx);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        found
          ? fmt(t("office.closed.matching.a11y"), { name: room.name, count, matching })
          : fmt(t("office.closed.a11y"), { name: room.name, count })
      }
      onPress={() => onPress(room.workspaceId)}
      style={{
        position: "absolute",
        left: closed.at.x * tilePx - padX,
        top: (closed.at.y - 1) * tilePx - padTop,
        width: tilePx + 2 * padX,
        height: 2 * tilePx + padTop,
        paddingHorizontal: padX,
        justifyContent: "flex-end",
        borderRadius: 3,
        borderWidth: found ? 1 : 0,
        borderColor: theme.colors.accent,
        opacity: dimmed ? DIMMED : 1,
        zIndex: closed.at.y,
      }}
    >
      <ArchiveSprite theme={theme} tile={tilePx} count={count} label={found ? `${matching}/${count}` : String(count)} />
    </Pressable>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// The scene
// ─────────────────────────────────────────────────────────────────────────────

interface CastMember {
  agentId: string;
  agent: PaseoAgent;
  presence: Presence;
  places: Places;
  placesKey: string;
  breakKey: string;
  seatKey: string;
  corridorX: number;
  roomId: string;
  visiting: boolean;
}

/** More than this leaving at once is a change of view, not people leaving: they are dropped. */
const MAX_DEPARTING = 4;

export interface OfficeSceneProps {
  theme: PluginTheme;
  office: Office;
  /** Pixels per tile. */
  tile: number;
  nodes: ReadonlyMap<string, CrewNode>;
  /** The whole directory, for visitors, who are not in `nodes`. */
  agents: ReadonlyMap<string, PaseoAgent>;
  presences: ReadonlyMap<string, Presence>;
  /** Approval plates; live slots only, so none of them is stale (see use-feed). */
  bubbles: ReadonlyMap<string, BotBubble>;
  /** Agents whose tail ends in unread output: their desk keeps an envelope. */
  unread: ReadonlySet<string>;
  /** 各 bot 的例行道具状态（方案 A）：botId → 档位；只有例行桌消费，缺省不画。 */
  routineProps?: ReadonlyMap<string, RoutinePropState> | null;
  selected: string | null;
  /** When set, everyone outside it is dimmed in place. */
  highlighted: ReadonlySet<string> | null;
  /** Reduced motion: no walking, no frames. */
  still: boolean;
  onSelect: (agentId: string) => void;
  /** A closed agent has walked out of the door. */
  onLeft: (agentId: string) => void;
  /** The cabinet of a room's closed chats was pressed. */
  onOpenClosed: (botId: string) => void;
  /** The width of the pane, in pixels: the office sits in the middle of it. */
  available: number;
  /** The rooms on screen, as the scroll position changes. */
  onRoomsInView?: (botIds: readonly string[]) => void;
  /** What was reported there, once known: nobody in any other room is animated. */
  inView?: readonly string[] | null;
}

export function OfficeScene({
  theme,
  office,
  tile: tilePx,
  nodes,
  agents,
  presences,
  bubbles,
  unread,
  routineProps = null,
  selected,
  highlighted,
  still: reduced,
  onSelect,
  onLeft,
  onOpenClosed,
  available,
  onRoomsInView,
  inView = null,
}: OfficeSceneProps) {
  const seen = useMemo(() => (inView ? new Set(inView) : null), [inView]);
  const width = office.width * tilePx;
  const height = office.height * tilePx;
  const scroll = useRef({ top: 0, height: 0 });
  const reported = useRef("");
  const report = () => {
    if (!onRoomsInView || scroll.current.height === 0) return;
    const rooms = roomsInView(office, scroll.current.top / tilePx, (scroll.current.top + scroll.current.height) / tilePx);
    const key = rooms.join("|");
    if (key === reported.current) return;
    reported.current = key;
    onRoomsInView(rooms);
  };
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    reportRef.current();
  }, [office, tilePx]);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scroll.current.top = event.nativeEvent.contentOffset.y;
    report();
  };
  const onLayout = (event: LayoutChangeEvent) => {
    scroll.current.height = event.nativeEvent.layout.height;
    report();
  };

  // A room's mail is every pending approval of the agents in it, counted from
  // the directory: the live feed keeps plates only for the agents its budget
  // covers, and a room must not show 0 while its people are still waiting.
  const mail = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [agentId, agent] of agents) {
      const pending = agent.pendingPermissions.length;
      if (pending === 0) continue;
      const room = office.roomOf.get(agentId);
      if (room !== undefined) counts.set(room, (counts.get(room) ?? 0) + pending);
    }
    return counts;
  }, [agents, office]);

  const seated = useMemo(() => [...office.desks.values()], [office]);
  const dim = (agentId: string) => highlighted !== null && !highlighted.has(agentId);

  // Everyone who can be drawn as a character, with where each of their spots is in this layout.
  const cast = useMemo(() => {
    const rooms = new Map(office.rooms.map((room) => [room.workspaceId, room]));
    const out = new Map<string, CastMember>();
    const add = (agentId: string, agent: PaseoAgent, room: Room, desk: Desk | null, spot: Point | null) => {
      const presence = presences.get(agentId);
      if (!presence) return;
      // On a break it is wherever the break took it; otherwise this spot is only somewhere to have come from.
      const away =
        presence.activity === "wandering" || presence.activity === "gathering" || presence.activity === "visiting";
      const home = spot ?? (away ? presence.at : { x: room.lounge.walkway.x + 1, y: room.lounge.walkway.y });
      const lounge: Place = { at: home, aisleY: away ? presence.aisleY : home.y };
      const places: Places = {
        seat: desk ? { at: desk.seat, aisleY: desk.aisleY } : lounge,
        stand: desk ? { at: desk.stand, aisleY: desk.aisleY } : lounge,
        lounge,
        out: { at: room.door, aisleY: room.door.y },
      };
      const placesKey = (["seat", "stand", "lounge", "out"] as const)
        .map((name) => `${places[name].at.x},${places[name].at.y},${places[name].aisleY}`)
        .join("|");
      // The place's own name, which a reshape of the room does not change: only the agent moving on does.
      const breakKey = presence.placeId ?? "desk";
      out.set(agentId, { agentId, agent, presence, places, placesKey, breakKey, seatKey: desk?.seatKey ?? "visitor", corridorX: room.corridorX, roomId: room.workspaceId, visiting: desk === null });
    };
    for (const desk of seated) {
      const node = nodes.get(desk.agentId);
      const room = rooms.get(office.roomOf.get(desk.agentId) ?? "");
      if (node && room) add(desk.agentId, node.agent, room, desk, null);
    }
    for (const visitor of office.visitors.values()) {
      const agent = agents.get(visitor.agentId);
      const room = rooms.get(visitor.workspaceId);
      if (agent && room) add(visitor.agentId, agent, room, null, visitor.at);
    }
    return out;
  }, [office, seated, nodes, agents, presences]);

  // What was drawn last time: a character new to a room that was already there walks in,
  // and one that left a room that is still there walks out before it is dropped.
  const drawn = useRef<{ tile: number; rooms: Set<string>; cast: Map<string, CastMember> } | null>(null);
  const departing = useRef(new Map<string, CastMember>());
  const motions = useRef(new Map<string, Motion>());
  const [, redraw] = useState(0);
  const before = drawn.current;
  const sameScale = before?.tile === tilePx;
  const roomIds = new Set(office.rooms.map((room) => room.workspaceId));
  for (const id of cast.keys()) departing.current.delete(id);
  if (before && sameScale && !reduced) {
    for (const [id, member] of before.cast) {
      if (cast.has(id) || departing.current.has(id)) continue;
      if (roomIds.has(member.roomId) && departing.current.size < MAX_DEPARTING) departing.current.set(id, member);
    }
  } else departing.current.clear();
  const entering = (member: CastMember) => Boolean(before && sameScale && before.rooms.has(member.roomId) && !before.cast.has(member.agentId));
  const motionOf = (member: CastMember, enter: boolean) => {
    let motion = motions.current.get(member.agentId);
    if (!motion) {
      const start = enter && !reduced ? member.places.out.at : member.places[spotOf(member.presence.activity)].at;
      motion = createMotion(restingAt({ x: start.x * tilePx, y: start.y * tilePx }, Date.now()));
      motions.current.set(member.agentId, motion);
    }
    return motion;
  };
  useEffect(() => {
    drawn.current = { tile: tilePx, rooms: roomIds, cast };
    for (const id of motions.current.keys()) {
      if (!cast.has(id) && !departing.current.has(id)) motions.current.delete(id);
    }
  });
  const onGone = useCallback((agentId: string) => {
    if (departing.current.delete(agentId)) redraw((count) => count + 1);
  }, []);
  const everyone = [...cast.values(), ...departing.current.values()];

  return (
    <ScrollView style={{ flex: 1 }} onScroll={onScroll} onLayout={onLayout} scrollEventThrottle={200}>
      {/* Only a width too narrow for one desk scrolls sideways. */}
      <ScrollView
        horizontal
        scrollEnabled={office.cramped}
        contentContainerStyle={{ minWidth: "100%", height }}
      >
        {/* A pane is rarely a whole number of tiles wide: the office sits in the middle of what is left
            over, on a device pixel so that nothing in it softens. */}
        <View style={{ width, height, marginLeft: snapToDevice(Math.max(0, (available - width) / 2)) }}>
          {office.rooms.map((room) => (
            <RoomBackdrop key={room.workspaceId} theme={theme} tile={tilePx} room={room} />
          ))}
          {office.building ? (
            <FrameBackdrop theme={theme} tile={tilePx} rooms={office.rooms} depth={office.building.depth} />
          ) : null}
          {office.rooms.map((room) => (
            <RoomSign
              key={room.workspaceId}
              theme={theme}
              tile={tilePx}
              room={room}
              mail={mail.get(room.workspaceId) ?? 0}
            />
          ))}
          {office.rooms.map((room) => {
            const matching = highlighted && room.closed ? room.closed.ids.filter((id) => highlighted.has(id)).length : null;
            return (
              <ClosedFixture
                key={`closed:${room.workspaceId}`}
                theme={theme}
                tile={tilePx}
                room={room}
                matching={matching}
                dimmed={highlighted !== null && matching === 0}
                onPress={onOpenClosed}
              />
            );
          })}
          {seated.map((desk) => {
            const node = nodes.get(desk.agentId);
            if (!node) return null;
            return (
              <DeskCell
                key={desk.agentId}
                theme={theme}
                tile={tilePx}
                node={node}
                desk={desk}
                presence={presences.get(desk.agentId)}
                selected={selected === desk.agentId}
                dimmed={dim(desk.agentId)}
                still={reduced}
                unseen={seen !== null && !seen.has(office.roomOf.get(desk.agentId) ?? "")}
                unread={unread.has(desk.agentId)}
                // D1（advisor-2）：bot 维度聚合成立，但贴图只画例行桌（botRoleOf=routine）——primary/delegated 桌位不重复。
                routineProp={botRoleOf(node.agent) === "routine" ? routineProps?.get(botOf(node.agent) ?? "") ?? null : null}
                onPress={onSelect}
              />
            );
          })}
          {everyone.map((member) => {
            const leaving = !cast.has(member.agentId);
            const enter = !leaving && entering(member);
            return (
              <Character
                key={member.agentId}
                theme={theme}
                tile={tilePx}
                agent={member.agent}
                presence={member.presence}
                places={member.places}
                placesKey={member.placesKey}
                breakKey={member.breakKey}
                seatKey={member.seatKey}
                corridorX={member.corridorX}
                enter={enter}
                leaving={leaving}
                motion={motionOf(member, enter)}
                visiting={member.visiting}
                saying={bubbles.get(member.agentId)?.label ?? null}
                selected={selected === member.agentId}
                dimmed={dim(member.agentId)}
                still={reduced}
                unseen={seen !== null && !seen.has(member.roomId)}
                onPress={onSelect}
                onGone={onGone}
                onLeft={onLeft}
              />
            );
          })}
          {[...bubbles.values()].map((bubble) => {
            const member = cast.get(bubble.agentId);
            const motion = motions.current.get(bubble.agentId);
            if (!member || !motion || !member.presence.visible || dim(bubble.agentId)) return null;
            return (
              <ApprovalPlate
                key={`${bubble.agentId}:${bubble.key}`}
                theme={theme}
                tile={tilePx}
                bubble={bubble}
                motion={motion}
                home={member.places[spotOf(member.presence.activity)].at}
                clearPx={bubbleClearance(spotOf(member.presence.activity), member.presence.emote !== null) * tilePx}
                officeWidth={width}
                still={reduced}
              />
            );
          })}
        </View>
      </ScrollView>
    </ScrollView>
  );
}

