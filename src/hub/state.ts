import { ArraySchema, MapSchema, Schema, type } from "@colyseus/schema";
import { PADS } from "./shared/layout.js";

export class HubPlayer extends Schema {
  @type("string") name = "";
  @type("string") uid = ""; // verified Bloxity id, for chat bubbles; "" = guest
  @type("string") avatar = "";
  @type("int16") x = 0;
  @type("int16") y = 0;
  @type("int16") z = 0;
  @type("uint8") yaw = 0;
  @type("uint8") st = 0;
  @type("uint8") sp = 0;
  @type("uint16") t = 0;
  @type("string") emote = "";
  @type("uint8") emoteN = 0;
  @type("int8") pad = -1; // the party they are in
  @type("boolean") away = false;
}
export class HubPad extends Schema {
  @type("uint8") st = 0; // protocol.js PAD
  @type("string") host = "";
  @type("uint8") stage = 1;
  @type("boolean") tower = false;
  @type("string") mode = "standard";
  @type("string") difficulty = "easy";
  @type("uint8") monsters = 1;
  @type("uint8") size = 6;
  @type("uint8") left = 0; // s on the clock
  @type(["string"]) members = new ArraySchema<string>();
}
export class HubState extends Schema {
  @type({ map: HubPlayer }) players = new MapSchema<HubPlayer>();
  @type([HubPad]) pads = new ArraySchema<HubPad>(...PADS.map((p) => Object.assign(new HubPad(), p.kind === "solo" && { size: 1 })));
}
