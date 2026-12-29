/* Shared Boston Sports Hub postseason standings and round-by-round bracket. */
(() => {
  "use strict";
  const sports = { nfl: "football", nba: "basketball", nhl: "hockey", mlb: "baseball" };
  const expected = { nfl: 16, nba: 15, nhl: 16, mlb: 15 };
  const limits = { nfl: 7, nba: 10, nhl: 8, mlb: 6 };
  const rules = {
    nfl: "Four division winners and three wild cards per conference. Seed 1 receives a first-round bye.",
    nba: "Seeds 1–6 qualify directly; positions 7–10 enter the Play-In for the last two places.",
    nhl: "The top three in each division and two wild cards per conference qualify.",
    mlb: "Three division winners and three wild cards per league. Seeds 1–2 receive a first-round bye."
  };
  const rounds = {
    nfl: ["Wild Card", "Divisional Round", "Conference Championships", "Super Bowl"],
    nba: ["Play-In", "First Round", "Conference Semifinals", "Conference Finals", "NBA Finals"],
    nhl: ["First Round", "Second Round", "Conference Finals", "Stanley Cup Final"],
    mlb: ["Wild Card Series", "Division Series", "League Championship Series", "World Series"]
  };
  const stateByContainer = new WeakMap();
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[c]);
  const numeric = value => value === undefined || value === null || value === "" ||
    !Number.isFinite(Number(value)) ? null : Number(value);
  function stat(entry, name) {
    return (entry.stats || []).find(s => String(s.name).toLowerCase() === name.toLowerCase()) || {};
  }
  function value(entry, name) {
    const s = stat(entry, name);
    return s.displayValue ?? s.value ?? "—";
  }
  function parseStandings(data, config) {
    const groups = (data.children || []).map(group => ({
      name: group.name,
      abbreviation: group.abbreviation,
      teams: (group.standings?.entries || []).map(entry => {
        const team = entry.team || {};
        const code = String(team.abbreviation || "").toUpperCase();
        const clincher = stat(entry, "clincher");
        const status = String(clincher.description || "");
        return {
          id: String(team.id || ""), name: team.displayName || team.name || "",
          abbreviation: (config.aliases || {})[code] || code,
          seed: numeric(stat(entry, "playoffSeed").value),
          wins: value(entry, "wins"), losses: value(entry, "losses"),
          ties: value(entry, "ties"), ot: value(entry, "otLosses"), points: value(entry, "points"),
          pointsNumber: numeric(stat(entry, "points").value),
          regulationWins: numeric(stat(entry, "regWins").value),
          totalWins: numeric(stat(entry, "wins").value),
          clincher: clincher.displayValue && /clinched|eliminated/i.test(status) ? status : ""
        };
      })
    }));
    if (groups.length !== 2 || groups.some(group => !group.name || group.teams.length !== expected[config.league] ||
       new Set(group.teams.map(t => t.id)).size !== expected[config.league] ||
       group.teams.some(t => !t.id || !t.name))) throw Error("Incomplete playoff standings");
    return groups;
  }
  function seeded(group) {
    const seeds = group.teams.map(t => t.seed);
    return seeds.every(n => Number.isInteger(n) && n >= 1 && n <= group.teams.length) &&
      new Set(seeds).size === group.teams.length;
  }
  function classify(group, config) {
    const league = config.league;
    if (!seeded(group)) return { rows: group.teams.map(t => ({ ...t, slot: "—", qualifies: false, position: "Not available" })), available: false };
    const ordered = [...group.teams].sort((a,b) => a.seed - b.seed);
    if (league !== "nhl") {
      return { available: true, rows: ordered.map(t => {
        const s = t.seed;
        let position, qualifies = s <= limits[league];
        if (!qualifies) position = "Outside";
        else if (league === "nba") position = s <= 6 ? "Direct playoff place" : "Play-In place";
        else if (league === "nfl") position = s === 1 ? "First-round bye" : s <= 4 ? "Division leader" : "Wild card";
        else position = s <= 2 ? "First-round bye" : s === 3 ? "Division leader" : "Wild card";
        return { ...t, slot: String(s), qualifies, position };
      }) };
    }
    // The NHL is division-based, not simply the top eight in the conference.
    // ESPN's published conference position breaks equal-points ordering.
    const byPoints = (a,b) => (b.pointsNumber ?? -1) - (a.pointsNumber ?? -1) || a.seed - b.seed;
    const divisions = Object.entries(config.divisions || {}).filter(([,codes]) =>
      ordered.some(t => codes.includes(t.abbreviation)));
    const rows = [], chosen = new Set();
    if (divisions.length !== 2 || divisions.some(([, codes]) =>
      ordered.filter(t => codes.includes(t.abbreviation)).length !== 8) ||
      ordered.some(t => t.pointsNumber === null)) {
      return { available: false, rows: ordered.map(t => ({ ...t, slot:"—", qualifies:false, position:"Not available" })) };
    }
    for (const [name, codes] of divisions) {
      const top = ordered.filter(t => codes.includes(t.abbreviation)).sort(byPoints).slice(0,3);
      top.forEach((t,i) => {
        chosen.add(t.id);
        rows.push({ ...t, slot: name.replace(" Division","") + " " + (i+1), qualifies:true, position:"Division place" });
      });
    }
    ordered.filter(t => !chosen.has(t.id)).sort(byPoints).forEach((t,i) =>
      rows.push({ ...t, slot:i < 2 ? "WC " + (i+1) : "—", qualifies:i<2, position:i<2 ? "Wild card" : "Outside" }));
    return { available: true, rows };
  }
  function labelSeason(league, season) {
    return league === "nba" || league === "nhl" ? (season-1) + "–" + String(season).slice(-2) : String(season);
  }
  async function fetchJSON(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const r = await fetch(url, { cache:"no-store", signal:controller.signal });
      if (!r.ok) throw Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  async function loadPicture(config) {
    const { league, season } = config;
    for (const year of [season, season-1, season-2]) {
      try {
        const data = await fetchJSON("https://site.api.espn.com/apis/v2/sports/" + sports[league] + "/" + league +
          "/standings?season=" + year + "&type=2&region=us&lang=en&limit=100");
        if (Number(data.season?.year) !== year || (data.children || []).some(g => Number(g.standings?.season) !== year || Number(g.standings?.seasonType) !== 2)) throw Error("Wrong standing season");
        const groups = parseStandings(data,config).map(g => ({ ...g, ...classify(g,config) }));
        return { season:year, groups };
      } catch (error) { console.warn("Playoff picture:",year,error); }
    }
    throw Error("Playoff standings are unavailable.");
  }
  function record(t,league) {
    return [t.wins, t.losses, ...(league === "nfl" ? [t.ties] : league === "nhl" ? [t.ot] : [])].join("–");
  }
  function pictureHTML(state) {
    const { league,teamId,highlight } = state.config;
    const picture = state.picture;
    const title = labelSeason(league,picture.season) + " " + league.toUpperCase() + " playoff picture";
    return '<h3>' + esc(title) + '</h3>' +
      (picture.season !== state.config.season ? '<p class="summary">Previous season — current season data unavailable.</p>' : '') +
      '<p class="summary">' + esc(rules[league]) + ' Positions are provisional until confirmed. Clinching status is supplied by ESPN.</p>' +
      picture.groups.map(g => '<h3>' + esc(g.name) + '</h3>' +
        (!g.available ? '<p class="summary">Playoff positions are not available for this conference yet.</p>' : '') +
        '<div class="table-wrap"><table><thead><tr><th>Position</th><th>Team</th><th>Record</th>' +
        (league === "nhl" ? '<th>PTS</th>' : '') + '<th>Status</th></tr></thead><tbody>' +
        g.rows.map(t => {
          const status = t.clincher || t.position;
          return '<tr class="' + (t.id === teamId ? esc(highlight) : '') + '"><td>' + esc(t.slot) +
            '</td><td>' + esc(t.name) + '</td><td>' + esc(record(t,league)) + '</td>' +
            (league === "nhl" ? '<td>' + esc(t.points) + '</td>' : '') + '<td>' + esc(status) + '</td></tr>';
        }).join("") + '</tbody></table></div>').join("");
  }
  function roundOf(event, league) {
    const c = event.competitions?.[0] || {};
    const note = (c.notes || []).map(n=>n.headline || "").join(" ");
    const s = (note + " " + (event.week?.text || "")).toLowerCase();
    if (league === "nfl") {
      if (/super bowl/.test(s) && !/pro bowl/.test(s)) return "Super Bowl";
      if (/championship/.test(s)) return "Conference Championships";
      if (/divisional/.test(s)) return "Divisional Round";
      if (/wild card/.test(s)) return "Wild Card";
    } else if (league === "nba") {
      if (/play.in/.test(s)) return "Play-In";
      if (/1st round|first round/.test(s)) return "First Round";
      if (/semifinal|semi.final|2nd round/.test(s)) return "Conference Semifinals";
      if (/east(ern)? (conference )?final|west(ern)? (conference )?final|conference finals/.test(s)) return "Conference Finals";
      if (/nba finals|nba final/.test(s)) return "NBA Finals";
    } else if (league === "nhl") {
      if (/1st round|first round/.test(s)) return "First Round";
      if (/2nd round|second round|semifinal/.test(s)) return "Second Round";
      if (/east(ern)? (conference )?final|west(ern)? (conference )?final|conference finals/.test(s)) return "Conference Finals";
      if (/stanley cup final/.test(s)) return "Stanley Cup Final";
    } else if (league === "mlb") {
      if (/alwc|nlwc|wild card/.test(s)) return "Wild Card Series";
      if (/alds|nlds|division series/.test(s)) return "Division Series";
      if (/alcs|nlcs|league championship/.test(s)) return "League Championship Series";
      if (/world series/.test(s)) return "World Series";
    }
    return null;
  }
  function collectSeries(events,league,season) {
    const seen = new Set(), matches = new Map();
    for (const event of events) {
      const c = event.competitions?.[0];
      const type = Number(event.seasonType?.type ?? event.seasonType?.id ?? event.season?.type);
      if (!event.id || seen.has(String(event.id)) || Number(event.season?.year) !== season || (type !== 3 && !(league === "nba" && type === 5)) || !c) continue;
      const round = roundOf(event,league);
      if (!round || (type === 5 && round !== "Play-In")) continue;
      const teams = (c.competitors || []).filter(t => t.team?.id && (t.team.displayName || t.team.name));
      if (teams.length !== 2 || teams.some(t => !/^\d+$/.test(String(t.team.id)))) continue;
      seen.add(String(event.id));
      teams.sort((a,b)=>String(a.team.id).localeCompare(String(b.team.id)));
      const key = round + ":" + teams.map(t=>t.team.id).join("-");
      if (!matches.has(key)) matches.set(key,{round,teams:teams.map(t=>({id:String(t.team.id),name:t.team.displayName || t.team.name})),games:[]});
      const status = c.status?.type || event.status?.type || {};
      if (/cancel|postpon/i.test(status.name || "")) continue;
      const winner = status.completed && teams.filter(t=>t.winner===true).length === 1 ? teams.find(t=>t.winner===true).team.id : null;
      matches.get(key).games.push({ id:String(event.id), date:event.date || c.date, completed:status.completed === true,
        winner: winner === null ? null : String(winner),
        scores: teams.map(t=> t.score?.displayValue ?? t.score?.value ?? t.score ?? "—") });
    }
    return [...matches.values()].filter(m=>m.games.length).map(m=>{
      m.games.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
      m.wins=m.teams.map(t=>m.games.filter(g=>g.winner===t.id).length);
      return m;
    });
  }
  async function fetchBracket(picture,config) {
    const { league } = config, season = picture.season;
    if (!picture.groups.every(g=>g.available)) throw Error("Playoff positions are not available.");
    // Playoff schedules for the qualifying teams include all rounds, including opponents,
    // without downloading an entire regular-season scoreboard. Deduplicate each game.
    const ids = [...new Set(picture.groups.flatMap(g=>g.rows.filter(t=>t.qualifies ||
      /clinched.*playoff|clinched.*play.in/i.test(t.clincher)).map(t=>t.id)))];
    const jobs = ids.map(id => ({id,type:3}));
    if (league==="nba") {
      const playInIds = [...new Set(picture.groups.flatMap(g=>g.rows.filter(t=>t.seed>=7 && t.seed<=10).map(t=>t.id)))];
      jobs.push(...playInIds.map(id=>({id,type:5})));
    }
    const events = [], failures = [];
    let index = 0;
    await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{
      while(index<jobs.length) {
        const {id,type}=jobs[index++];
        if (!/^\d+$/.test(id)) { failures.push(id);continue; }
        try {
          const data=await fetchJSON("https://site.api.espn.com/apis/site/v2/sports/" + sports[league] + "/" + league +
            "/teams/" + id + "/schedule?season=" + season + "&seasontype=" + type);
          if (!Array.isArray(data.events)) throw Error("Missing schedule");
          if (data.events.length && !data.events.some(e=>Number(e.season?.year)===season &&
            Number(e.seasonType?.type ?? e.seasonType?.id ?? e.season?.type)===type)) throw Error("Wrong season");
          events.push(...data.events);
        } catch (error) { failures.push(id);console.warn("Playoff schedule unavailable:",id,error); }
      }
    }));
    if (!jobs.length || failures.length===jobs.length) throw Error("Postseason schedules could not be loaded.");
    return {matches:collectSeries(events,league,season),partial:failures.length>0};
  }
  function bestOf(league,round) {
    if (league==="nfl" || round==="Play-In") return 1;
    if (league==="mlb") return round==="Wild Card Series" ? 3 : round==="Division Series" ? 5 : 7;
    return 7;
  }
  function bracketHTML(state) {
    const {league,teamId,highlight}=state.config;
    const {matches,partial}=state.bracket;
    const label=labelSeason(league,state.picture.season)+" "+league.toUpperCase()+" playoffs";
    if (!matches.length) return '<h3>'+esc(label)+'</h3><div class="empty">'+
      (partial ? 'Some postseason schedules were unavailable. Refresh to try again.' : 'No postseason matchups have been published for this season yet.')+'</div>';
    return '<h3>'+esc(label)+'</h3>'+(partial?'<p class="summary">Some schedules could not be loaded. The bracket may be incomplete; refresh to retry.</p>':'')+
      rounds[league].map(round=>{
        const games=matches.filter(m=>m.round===round).sort((a,b)=>String(a.games[0].date).localeCompare(String(b.games[0].date)));
        const bo=bestOf(league,round), required=Math.ceil(bo/2);
        return '<h3>'+esc(round)+'</h3>'+
          (!games.length?'<p class="summary">Matchups not yet available.</p>':'<div class="table-wrap"><table><thead><tr><th>Matchup</th><th>'+ (bo===1?'Result':'Series') +'</th></tr></thead><tbody>'+
            games.map(m=>{
              const complete=m.wins.some(w=>w>=required);
              let result="Scheduled";
              if (bo===1) {
                const g=m.games.find(g=>g.completed && g.winner);
                if (g) result=g.scores.map(String).join(" – ");
              } else if (m.wins.some(w=>w>0)) result=m.wins.join(" – ")+(complete?" · Final":"");
              else if (m.games.some(g=>!g.completed)) result="0 – 0";
              return '<tr class="'+(m.teams.some(t=>t.id===teamId)?esc(highlight):'')+'"><td>'+
                m.teams.map(t=>esc(t.name)).join(' vs ')+'</td><td>'+esc(result)+'</td></tr>';
            }).join('')+'</tbody></table></div>');
      }).join('');
  }
  function draw(state) {
    if (!state.active) return;
    const c=state.container;
    const selected=state.mode;
    c.innerHTML='<div class="playoffs-subtabs" role="group" aria-label="Playoffs view">'+
      '<button type="button" data-mode="picture" aria-pressed="'+(selected==="picture")+'">Playoff Picture</button>'+
      '<button type="button" data-mode="bracket" aria-pressed="'+(selected==="bracket")+'">Playoff Bracket</button></div>'+
      '<div class="playoffs-content" aria-live="polite"></div>';
    c.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>{
      state.mode=b.dataset.mode;
      state.revealed=false;
      draw(state);
    }));
    const p=c.querySelector('.playoffs-content');
    if (selected==="bracket"&&!state.revealed) {
      p.innerHTML='<div class="empty"><p>Playoff matchups and series results may contain spoilers.</p><button type="button" class="playoff-reveal">Reveal playoff bracket</button></div>';
      p.querySelector('.playoff-reveal').addEventListener('click',()=>{state.revealed=true;draw(state);});
      return;
    }
    if (state.error) { p.innerHTML='<div class="empty">'+esc(state.error)+' Please refresh standings to try again.</div>';return; }
    if (!state.picture) {
      p.innerHTML='<div class="empty">Loading playoff picture…</div>';
      if (!state.picturePending) {
        const generation=state.generation;state.picturePending=true;
        loadPicture(state.config).then(picture=>{if(generation===state.generation)state.picture=picture;})
          .catch(error=>{if(generation===state.generation)state.error=error.message;})
          .finally(()=>{if(generation===state.generation){state.picturePending=false;draw(state);}});
      }
      return;
    }
    if (selected==="picture") { p.innerHTML=pictureHTML(state);return; }
    if (state.bracketError) {p.innerHTML='<div class="empty">'+esc(state.bracketError)+' Please refresh standings to try again.</div>';return;}
    if (state.bracket) { p.innerHTML=bracketHTML(state);return; }
    p.innerHTML='<div class="empty">Loading postseason matchups…</div>';
    if (!state.bracketPending) {
      const generation=state.generation;state.bracketPending=true;
      fetchBracket(state.picture,state.config).then(bracket=>{if(generation===state.generation)state.bracket=bracket;})
        .catch(error=>{if(generation===state.generation)state.bracketError=error.message;})
        .finally(()=>{if(generation===state.generation){state.bracketPending=false;draw(state);}});
    }
  }
  function show(container,config) {
    let state=stateByContainer.get(container);
    if (!state || state.config.season!==config.season) {
      state={container,config,mode:"picture",revealed:false,active:true,generation:0};
      stateByContainer.set(container,state);
    } else state.active=true;
    draw(state);
  }
  function hide(container) {
    const state=stateByContainer.get(container);
    if (state) {state.active=false;state.revealed=false;state.mode="picture";}
  }
  function refresh(container) {
    const state=stateByContainer.get(container);
    if (!state) return;
    state.generation++;
    Object.assign(state,{picture:null,bracket:null,error:null,bracketError:null,picturePending:false,bracketPending:false});
    draw(state);
  }
  window.BSHPlayoffs={show,hide,refresh};
  if (typeof module!=="undefined" && module.exports) module.exports={parseStandings,classify,collectSeries,roundOf,bracketHTML,bestOf};
})();
