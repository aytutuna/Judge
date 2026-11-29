import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isOffensive } from "../lib/friends/blocklist";
import { checkUsername, foldUsername, hasValidShape, lookalikeKey } from "../lib/friends/username";

describe("username shape", () => {
  const good = ["abc", "alice_01", "a_b", "x1y", "a".repeat(20), "Bob_The_Builder"];
  const bad = [
    "ab", // too short
    "a".repeat(21), // too long
    "1abc", // starts with a digit
    "_abc", // starts with an underscore
    "a__b", // double underscore
    "abc_", // trailing underscore
    "a1_2", // only one letter
    "ab c", // space
    "ab-c", // dash
    "ünal", // not ASCII
    "abK", // Kelvin sign folds to k, still refused
    "",
  ];

  it("accepts plain names in any case", () => {
    for (const raw of good) {
      const folded = foldUsername(raw);
      expect(folded, raw).not.toBeNull();
      expect(hasValidShape(folded!), raw).toBe(true);
      expect(folded).toBe(raw.toLowerCase());
    }
  });

  it("refuses names that break a format rule as username_invalid", () => {
    for (const raw of bad) expect(checkUsername(raw), raw).toEqual({ ok: false, code: "username_invalid" });
  });
});

describe("the lookalike key (version 1, frozen)", () => {
  const pinned: [string, string][] = [
    ["alice_01", "alceol"],
    ["Alice01", "alceol"],
    ["a1ice_o1", "alceol"],
    ["Mississippi_1", "mlslslpl"],
    ["t00l", "tol"],
    ["bob_the_builder", "bobthebulder"],
    ["a1b2", "alb2"],
    ["aaa_bbb", "ab"],
    ["s5s", "s"],
    ["IIl", "l"],
  ];

  it("gives the pinned outputs", () => {
    for (const [name, key] of pinned) expect(lookalikeKey(name), name).toBe(key);
  });

  it("refuses a version it does not know", () => {
    expect(() => lookalikeKey("abc", 2)).toThrow();
  });
});

describe("reserved names", () => {
  const reserved = [
    "judge", "the_judge", "j_u_d_g_e", "okjudge", "judge_fan", "admin", "admin_bob", "adm1n", "support", "support_team", "Moderator_X",
    "official_x", "o0fficial", "staff", "system", "anonymous", "deleted", "unknown", "null", "nu11", "undefined", "party_a", "partyb",
    "side_c", "user", "user123", "user_12",
    "suppport", "juddge", "judgge", "okjuddge", "juudge", "admiin", "modderator", "officcial",
  ];
  const free = ["assistant_x", "nullius", "staffan", "systematic", "usernames", "partyanimal", "sidebar", "alice_01"];

  it("refuses them as username_unavailable", () => {
    for (const raw of reserved) expect(checkUsername(raw), raw).toEqual({ ok: false, code: "username_unavailable" });
  });

  it("leaves ordinary names that merely resemble them", () => {
    for (const raw of free) expect(checkUsername(raw).ok, raw).toBe(true);
  });
});

describe("l read as i", () => {
  it("refuses reserved and offensive names written with an l for an i", () => {
    for (const raw of ["nlgga", "bltch", "shlt", "hltler", "pedophlle", "whlte_power", "admln", "offlcial"]) {
      expect(checkUsername(raw), raw).toEqual({ ok: false, code: "username_unavailable" });
    }
  });

  it("does not turn short terms into ordinary words", () => {
    for (const raw of ["k9_unit", "agent_k", "as_good", "con_artist", "mr_con", "nigeria", "nigerian", "pis_pas"]) {
      expect(checkUsername(raw).ok, raw).toBe(true);
    }
    for (const raw of ["kkk_fan", "ass_man", "coon_x", "piss_off", "nigger_x"]) {
      expect(checkUsername(raw).ok, raw).toBe(false);
    }
  });
});

describe("offensive names", () => {
  const refused = [
    "fuck_you", "f4ck_off", "sh1t", "xxshitxx", "b1tch", "bitch_slap", "n1gger", "c_u_n_t", "hitler88", "heil_hitler", "k1llyourself",
    "nazi", "nazi_bob", "gay", "gay_bob", "g4y", "xxsluttyxx", "orospu_cocugu", "siktir_git", "putain99", "xx1488", "whore", "rapist_x",
    "porn_star", "kys", "dick_head",
    "kilyourself", "kil_yourself", "yarak", "conard", "scheise", "vafanculo", "ana1", "ana1_x", "mi1f", "nigggga", "f4ggot",
  ];
  const allowed = [
    "scunthorpe", "penistone", "essex_boy", "classic_cars", "cocktail_hour", "assassin_x", "analysis_pro", "therapist_amy",
    "shiitake_fan", "grape_soda", "mass_effect", "bass_player", "dickens_fan", "hello_world", "alice_01", "sussex_county",
    "vlado", "vlado_99", "tilt", "tilt_master", "tilts", "lisis", "pliss", "nigeria", "nigerian", "niger",
    "nigar", "nigar_92", "nigam_raj", "manigandan", "nigatu", "harnigan", "konigaard", "kanigara", "shinigami",
  ];

  it("refuses them as username_unavailable", () => {
    for (const raw of refused) expect(isOffensive(raw), raw).toBe(true);
    for (const raw of refused) expect(checkUsername(raw), raw).toEqual({ ok: false, code: "username_unavailable" });
  });

  it("does not trip over innocent words that contain a bad one", () => {
    for (const raw of allowed) expect(isOffensive(raw), raw).toBe(false);
  });
});

describe("source files", () => {
  it("hold no control characters", () => {
    const dir = path.join(__dirname, "..", "lib", "friends");
    for (const file of readdirSync(dir)) {
      const text = readFileSync(path.join(dir, file), "utf8");
      expect(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text), file).toBe(false);
    }
  });
});
