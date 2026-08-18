const express = require("express");
const fs = require("fs");
const path = require("path");
const { buildDatabase, marketValue } = require("./players");

const app = express();
app.use(express.json());
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

const SAVE_FILE = path.join(__dirname, "games.json");
let games = {};
try { games = JSON.parse(fs.readFileSync(SAVE_FILE, "utf8")); } catch (e) { games = {}; }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(SAVE_FILE, JSON.stringify(games), () => {});
  }, 500);
}

const BIG_CLUBS = ["Man City", "Liverpool", "Arsenal", "Chelsea", "Man United", "Tottenham", "Newcastle"];
const TACTICS = ["attacking", "balanced", "defensive"];

function code4() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for (let i = 0; i < 4; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return games[c] ? code4() : c;
}

function poisson(lambda) {
  let l = Math.exp(-lambda), k = 0, p = 1;
  do { k++; p *= Math.random(); } while (p > l);
  return k - 1;
}

// ---------- fixtures: double round robin for 20 teams ----------
function makeFixtures(teamNames) {
  const teams = [...teamNames];
  const n = teams.length;
  const rounds = [];
  const arr = teams.slice(1);
  for (let r = 0; r < n - 1; r++) {
    const round = [];
    const a = [teams[0], ...arr];
    for (let i = 0; i < n / 2; i++) {
      const home = a[i], away = a[n - 1 - i];
      if (r % 2 === 0) round.push({ home, away });
      else round.push({ home: away, away: home });
    }
    rounds.push(round);
    arr.push(arr.shift());
  }
  const second = rounds.map(r => r.map(m => ({ home: m.away, away: m.home })));
  return [...rounds, ...second].map(r => r.map(m => ({ ...m, hg: null, ag: null })));
}

// ---------- team strength ----------
function bestXI(game, teamName) {
  const ids = game.clubs[teamName].squad;
  const squad = ids.map(id => game.players[id]).filter(Boolean);
  const gks = squad.filter(p => p.pos === "GK").sort((a, b) => b.rating - a.rating);
  const out = squad.filter(p => p.pos !== "GK").sort((a, b) => b.rating - a.rating);
  const xi = [];
  if (gks[0]) xi.push(gks[0]);
  xi.push(...out.slice(0, 11 - xi.length));
  return xi;
}

function strengths(game, teamName) {
  const xi = bestXI(game, teamName);
  if (xi.length < 8) return { att: 55, def: 55 }; // badly short squad
  const avg = arr => arr.reduce((s, p) => s + p.rating, 0) / (arr.length || 1);
  const att = avg(xi.filter(p => p.pos === "FW" || p.pos === "MF"));
  const def = avg(xi.filter(p => p.pos === "DF" || p.pos === "GK"));
  const overall = avg(xi);
  return { att: att * 0.7 + overall * 0.3, def: def * 0.7 + overall * 0.3 };
}

function simMatch(game, m) {
  const A = strengths(game, m.home), B = strengths(game, m.away);
  const tA = game.clubs[m.home].tactic || "balanced";
  const tB = game.clubs[m.away].tactic || "balanced";
  let lh = 1.42 * Math.exp((A.att - B.def) / 10);
  let la = 1.12 * Math.exp((B.att - A.def) / 10);
  if (tA === "attacking") { lh *= 1.18; la *= 1.12; }
  if (tA === "defensive") { lh *= 0.85; la *= 0.78; }
  if (tB === "attacking") { la *= 1.18; lh *= 1.12; }
  if (tB === "defensive") { la *= 0.85; lh *= 0.78; }
  m.hg = poisson(Math.min(lh, 4.2));
  m.ag = poisson(Math.min(la, 4.2));
}

function tableFor(game) {
  const rows = {};
  for (const t of game.premTeams) rows[t] = { team: t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 };
  for (const round of game.fixtures) for (const m of round) {
    if (m.hg === null) continue;
    const h = rows[m.home], a = rows[m.away];
    h.p++; a.p++; h.gf += m.hg; h.ga += m.ag; a.gf += m.ag; a.ga += m.hg;
    if (m.hg > m.ag) { h.w++; h.pts += 3; a.l++; }
    else if (m.hg < m.ag) { a.w++; a.pts += 3; h.l++; }
    else { h.d++; a.d++; h.pts++; a.pts++; }
  }
  return Object.values(rows).sort((x, y) => y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf);
}

function log(game, text) {
  game.feed.unshift({ t: Date.now(), text });
  game.feed = game.feed.slice(0, 120);
}

// ---------- game creation ----------
function newGame(hostName) {
  const { players, clubs } = buildDatabase();
  const playerMap = {};
  players.forEach(p => playerMap[p.id] = p);
  for (const c of Object.values(clubs)) c.tactic = "balanced";
  const premTeams = Object.values(clubs).filter(c => c.prem).map(c => c.name);
  const game = {
    code: code4(),
    host: hostName,
    users: { [hostName]: { name: hostName, team: null } },
    players: playerMap,
    clubs,
    premTeams,
    started: false,
    season: 1,
    round: 0,
    fixtures: makeFixtures(premTeams),
    offers: [],
    offerSeq: 1,
    feed: [],
    created: Date.now()
  };
  log(game, "Game created. Waiting in the lobby.");
  games[game.code] = game;
  save();
  return game;
}

// ---------- offers and negotiation ----------
function humanOf(game, clubName) {
  return Object.values(game.users).find(u => u.team === clubName) || null;
}

function askingPrice(game, player, sellingClub) {
  let mult = 1.2;
  if (player.rating >= 88) mult = 1.6;
  else if (player.rating >= 84) mult = 1.45;
  else if (player.rating >= 80) mult = 1.3;
  if (player.age <= 22) mult += 0.15;
  const squadSize = game.clubs[sellingClub].squad.length;
  if (squadSize <= 14) mult += 0.25;
  return Math.round(player.value * mult * 10) / 10;
}

function doTransfer(game, offer) {
  const p = game.players[offer.playerId];
  const buyer = game.clubs[offer.toClub];
  const seller = game.clubs[p.club];
  if (buyer.budget < offer.fee) return { ok: false, msg: "Not enough budget to complete the deal." };
  if (buyer.squad.length >= 30) return { ok: false, msg: "Squad is full (30 max)." };
  buyer.budget = Math.round((buyer.budget - offer.fee) * 10) / 10;
  if (humanOf(game, seller.name) || seller.prem) seller.budget = Math.round((seller.budget + offer.fee) * 10) / 10;
  seller.squad = seller.squad.filter(id => id !== p.id);
  buyer.squad.push(p.id);
  const from = p.club;
  p.club = offer.toClub;
  p.listed = false;
  log(game, `TRANSFER: ${p.name} joins ${offer.toClub} from ${from} for £${offer.fee}m.`);
  return { ok: true };
}

function resolveAiSellerOffer(game, offer) {
  const p = game.players[offer.playerId];
  const ask = askingPrice(game, p, p.club);
  if (offer.fee >= ask || (p.listed && offer.fee >= p.value)) {
    // Club accepts. Does the player agree to the move?
    const buyerBig = BIG_CLUBS.includes(offer.toClub);
    if (p.rating >= 85 && !buyerBig && Math.random() < 0.45) {
      offer.status = "player_declined";
      offer.note = `${p.club} accepted £${offer.fee}m but ${p.name} turned down the move. Bigger clubs are circling.`;
      return;
    }
    const res = doTransfer(game, offer);
    offer.status = res.ok ? "accepted" : "failed";
    offer.note = res.ok ? `${p.club === offer.toClub ? "Done deal." : ""} Deal completed at £${offer.fee}m.` : res.msg;
  } else if (offer.fee >= ask * 0.72) {
    offer.status = "countered";
    offer.counterFee = ask;
    offer.note = `${p.club} rejected £${offer.fee}m and countered at £${ask}m.`;
  } else {
    offer.status = "declined";
    offer.note = `${p.club} rejected £${offer.fee}m out of hand. They value ${p.name} around £${ask}m.`;
  }
}

// ---------- weekly AI activity ----------
function aiInboundBids(game) {
  for (const user of Object.values(game.users)) {
    if (!user.team) continue;
    const club = game.clubs[user.team];
    const candidates = club.squad.map(id => game.players[id]).filter(p => p.listed || p.rating >= 84);
    if (!candidates.length) continue;
    const chance = candidates.some(p => p.listed) ? 0.75 : 0.16;
    if (Math.random() > chance) continue;
    const listed = candidates.filter(p => p.listed);
    const target = (listed.length ? listed : candidates)[Math.floor(Math.random() * (listed.length ? listed.length : candidates.length))];
    const foreign = Object.values(game.clubs).filter(c => !c.prem && !humanOf(game, c.name));
    const bidder = foreign[Math.floor(Math.random() * foreign.length)];
    const fee = Math.round(target.value * (target.listed ? (0.85 + Math.random() * 0.3) : (0.95 + Math.random() * 0.45)) * 10) / 10;
    game.offers.push({
      id: game.offerSeq++, playerId: target.id, fromClub: bidder.name, toClub: bidder.name,
      sellerClub: user.team, fee, status: "pending_seller", direction: "inbound", week: game.round
    });
    log(game, `${bidder.name} have bid £${fee}m for ${target.name} (${user.team}).`);
  }
}

function endOfSeason(game) {
  const table = tableFor(game);
  const prize = [45, 42, 40, 38, 35, 32, 29, 26, 24, 22, 20, 18, 17, 16, 15, 14, 12, 10, 9, 8];
  table.forEach((row, i) => {
    const club = game.clubs[row.team];
    club.budget = Math.round((club.budget + prize[i]) * 10) / 10;
  });
  log(game, `SEASON ${game.season} OVER. ${table[0].team} are champions! Prize money paid out to every club.`);
  game.history = game.history || [];
  game.history.push({ season: game.season, champion: table[0].team, table: table.map(r => ({ team: r.team, pts: r.pts })) });
  game.season++;
  game.round = 0;
  game.fixtures = makeFixtures(game.premTeams);
  for (const p of Object.values(game.players)) {
    p.age++;
    const drift = Math.random();
    if (p.age <= 23 && drift < 0.6) p.rating = Math.min(94, p.rating + (drift < 0.2 ? 2 : 1));
    else if (p.age >= 31 && drift < 0.55) p.rating = Math.max(60, p.rating - (drift < 0.2 ? 2 : 1));
    p.value = marketValue(p.rating, p.age, p.pos);
  }
}

// ---------- API ----------
app.post("/api/create", (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 20);
  if (!name) return res.status(400).json({ error: "Enter a manager name." });
  const game = newGame(name);
  res.json({ code: game.code });
});

app.post("/api/join", (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 20);
  const game = games[String(req.body.code || "").toUpperCase()];
  if (!game) return res.status(404).json({ error: "Game not found. Check the code." });
  if (!name) return res.status(400).json({ error: "Enter a manager name." });
  if (!game.users[name]) {
    if (Object.keys(game.users).length >= 10) return res.status(400).json({ error: "Lobby is full." });
    game.users[name] = { name, team: null };
    log(game, `${name} joined the game.`);
    save();
  }
  res.json({ code: game.code });
});

function getCtx(req, res) {
  const game = games[String(req.query.code || req.body.code || "").toUpperCase()];
  if (!game) { res.status(404).json({ error: "Game not found." }); return null; }
  const name = String(req.query.name || req.body.name || "");
  const user = game.users[name];
  if (!user) { res.status(403).json({ error: "You are not in this game." }); return null; }
  return { game, user };
}

app.post("/api/pick", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  if (game.started) return res.status(400).json({ error: "Season already started." });
  const team = req.body.team;
  if (!game.premTeams.includes(team)) return res.status(400).json({ error: "Pick a Premier League club." });
  if (humanOf(game, team) && humanOf(game, team).name !== user.name) return res.status(400).json({ error: "That club is taken." });
  user.team = team;
  log(game, `${user.name} will manage ${team}.`);
  save();
  res.json({ ok: true });
});

app.post("/api/start", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  if (user.name !== game.host) return res.status(403).json({ error: "Only the host can kick off." });
  if (!Object.values(game.users).every(u => u.team)) return res.status(400).json({ error: "Everyone needs to pick a club first." });
  game.started = true;
  log(game, `Season ${game.season} is underway. Unpicked clubs run on AI.`);
  save();
  res.json({ ok: true });
});

app.post("/api/tactic", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  if (!user.team) return res.status(400).json({ error: "Pick a club first." });
  if (!TACTICS.includes(req.body.tactic)) return res.status(400).json({ error: "Unknown tactic." });
  game.clubs[user.team].tactic = req.body.tactic;
  save();
  res.json({ ok: true });
});

app.post("/api/sim", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  if (user.name !== game.host) return res.status(403).json({ error: "Only the host can sim the matchweek." });
  if (!game.started) return res.status(400).json({ error: "Start the season first." });
  if (game.round >= game.fixtures.length) return res.status(400).json({ error: "Season is over." });
  const round = game.fixtures[game.round];
  for (const m of round) simMatch(game, m);
  game.round++;
  const results = round.map(m => `${m.home} ${m.hg}-${m.ag} ${m.away}`).join(" | ");
  log(game, `MATCHWEEK ${game.round}: ${results}`);
  aiInboundBids(game);
  if (game.round >= game.fixtures.length) endOfSeason(game);
  save();
  res.json({ ok: true });
});

app.post("/api/offer", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  if (!user.team) return res.status(400).json({ error: "Pick a club first." });
  const p = game.players[req.body.playerId];
  const fee = Math.round(Number(req.body.fee) * 10) / 10;
  if (!p) return res.status(400).json({ error: "Player not found." });
  if (p.club === user.team) return res.status(400).json({ error: "He already plays for you." });
  if (!(fee > 0)) return res.status(400).json({ error: "Enter a fee." });
  if (fee > game.clubs[user.team].budget) return res.status(400).json({ error: "That bid is over your budget." });
  if (game.clubs[p.club].squad.length <= 12) return res.status(400).json({ error: `${p.club} refuse to sell. Their squad is too thin.` });
  const offer = {
    id: game.offerSeq++, playerId: p.id, toClub: user.team, sellerClub: p.club,
    fee, week: game.round, direction: "outbound", buyerUser: user.name
  };
  const sellerHuman = humanOf(game, p.club);
  if (sellerHuman) {
    offer.status = "pending_seller";
    log(game, `${user.team} have bid £${fee}m for ${p.name} (${p.club}).`);
  } else {
    resolveAiSellerOffer(game, offer);
  }
  game.offers.unshift(offer);
  game.offers = game.offers.slice(0, 200);
  save();
  res.json({ ok: true, offer });
});

app.post("/api/respond", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  const offer = game.offers.find(o => o.id === Number(req.body.offerId));
  if (!offer) return res.status(404).json({ error: "Offer not found." });
  const p = game.players[offer.playerId];
  const action = req.body.action;
  const isSeller = user.team === offer.sellerClub;
  const isBuyer = offer.buyerUser === user.name;

  if (action === "withdraw" && isBuyer) { offer.status = "withdrawn"; save(); return res.json({ ok: true }); }

  if (offer.status === "pending_seller" && isSeller) {
    if (action === "accept") {
      if (offer.direction === "inbound") {
        // Selling to an AI club abroad
        const seller = game.clubs[offer.sellerClub];
        if (seller.squad.length <= 12) { offer.status = "failed"; offer.note = "Squad too thin to sell."; }
        else {
          seller.budget = Math.round((seller.budget + offer.fee) * 10) / 10;
          seller.squad = seller.squad.filter(id => id !== p.id);
          const buyer = game.clubs[offer.fromClub];
          buyer.squad.push(p.id);
          p.club = offer.fromClub; p.listed = false;
          offer.status = "accepted";
          log(game, `TRANSFER: ${p.name} leaves ${offer.sellerClub} for ${offer.fromClub}, £${offer.fee}m.`);
        }
      } else {
        const r = doTransfer(game, offer);
        offer.status = r.ok ? "accepted" : "failed";
        if (!r.ok) offer.note = r.msg;
      }
    } else if (action === "decline") {
      offer.status = "declined";
      log(game, `${offer.sellerClub} rejected the £${offer.fee}m bid for ${p.name}.`);
    } else if (action === "counter") {
      const cf = Math.round(Number(req.body.counterFee) * 10) / 10;
      if (!(cf > 0)) return res.status(400).json({ error: "Enter a counter fee." });
      offer.status = "countered"; offer.counterFee = cf;
      log(game, `${offer.sellerClub} want £${cf}m for ${p.name}.`);
    }
    save(); return res.json({ ok: true });
  }

  if (offer.status === "countered" && (isBuyer || (offer.direction === "inbound" && isSeller))) {
    if (action === "accept") {
      offer.fee = offer.counterFee;
      if (offer.direction === "inbound") return res.status(400).json({ error: "Not applicable." });
      const sellerHuman = humanOf(game, offer.sellerClub);
      if (sellerHuman) {
        const r = doTransfer(game, offer);
        offer.status = r.ok ? "accepted" : "failed";
        if (!r.ok) offer.note = r.msg;
      } else {
        if (game.clubs[offer.toClub].budget < offer.fee) return res.status(400).json({ error: "That counter is over your budget." });
        resolveAiSellerOffer(game, offer);
      }
    } else if (action === "decline") offer.status = "withdrawn";
    else if (action === "counter" && isBuyer) {
      const cf = Math.round(Number(req.body.counterFee) * 10) / 10;
      if (!(cf > 0)) return res.status(400).json({ error: "Enter a fee." });
      if (cf > game.clubs[offer.toClub].budget) return res.status(400).json({ error: "Over budget." });
      offer.fee = cf;
      const sellerHuman = humanOf(game, offer.sellerClub);
      if (sellerHuman) { offer.status = "pending_seller"; log(game, `${offer.toClub} came back with £${cf}m for ${p.name}.`); }
      else resolveAiSellerOffer(game, offer);
    }
    save(); return res.json({ ok: true });
  }
  res.status(400).json({ error: "You can't respond to this offer." });
});

app.post("/api/list", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  const p = game.players[req.body.playerId];
  if (!p || p.club !== user.team) return res.status(400).json({ error: "Not your player." });
  p.listed = !p.listed;
  if (p.listed) log(game, `${p.name} has been transfer listed by ${user.team}.`);
  save();
  res.json({ ok: true });
});

app.get("/api/state", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  const myTeam = user.team;
  const relevantOffers = game.offers.filter(o =>
    o.buyerUser === user.name || o.sellerClub === myTeam || o.toClub === myTeam
  ).slice(0, 40);
  res.json({
    code: game.code,
    you: user.name,
    host: game.host,
    started: game.started,
    season: game.season,
    round: game.round,
    totalRounds: game.fixtures.length,
    users: Object.values(game.users).map(u => ({ name: u.name, team: u.team })),
    premTeams: game.premTeams.map(t => ({
      name: t,
      manager: (humanOf(game, t) || {}).name || "AI",
      budget: game.clubs[t].budget,
      tactic: game.clubs[t].tactic,
      squadSize: game.clubs[t].squad.length
    })),
    myClub: myTeam ? {
      name: myTeam,
      budget: game.clubs[myTeam].budget,
      tactic: game.clubs[myTeam].tactic,
      squad: game.clubs[myTeam].squad.map(id => game.players[id])
    } : null,
    table: tableFor(game),
    thisWeek: game.round < game.fixtures.length ? game.fixtures[game.round] : [],
    lastWeek: game.round > 0 ? game.fixtures[game.round - 1] : [],
    myFixtures: myTeam ? game.fixtures.map((r, i) => {
      const m = r.find(x => x.home === myTeam || x.away === myTeam);
      return { week: i + 1, ...m };
    }) : [],
    offers: relevantOffers,
    feed: game.feed.slice(0, 40),
    history: game.history || []
  });
});

app.get("/api/market", (req, res) => {
  const ctx = getCtx(req, res); if (!ctx) return;
  const { game, user } = ctx;
  const q = String(req.query.q || "").toLowerCase();
  const league = req.query.league || "";
  const pos = req.query.pos || "";
  let list = Object.values(game.players).filter(p => p.club !== user.team);
  if (q) list = list.filter(p => p.name.toLowerCase().includes(q) || p.club.toLowerCase().includes(q));
  if (league) list = list.filter(p => p.league === league);
  if (pos) list = list.filter(p => p.pos === pos);
  list.sort((a, b) => b.rating - a.rating);
  res.json({
    players: list.slice(0, 60).map(p => ({
      ...p,
      asking: askingPrice(game, p, p.club),
      humanOwned: !!humanOf(game, p.club)
    })),
    leagues: [...new Set(Object.values(game.players).map(p => p.league))]
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Prem Career running on port ${PORT}`));
