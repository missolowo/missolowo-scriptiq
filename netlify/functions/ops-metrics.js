// ============================================
// MISSOLOWO SLATE — OPS METRICS
// ============================================
// Counts, and nothing else. Built for the automation workstream, which
// needs to know what the product is doing without being handed the keys
// to the database — and for us, so a run of failed payments is visible
// before a customer has to write in about it.
//
// WHAT IT NEVER RETURNS: names, email addresses, script content, titles,
// payment references, amounts. Every figure here is a row count. If a
// future metric cannot be expressed as a count, it does not belong in
// this file.
//
// Requires OPS_METRICS_KEY, sent as x-ops-key or ?key=. Individually the
// numbers are harmless; together they are our signup and revenue rate,
// which is nobody else's business.
// ============================================
const { createClient } = require('@supabase/supabase-js');

const { internalUserIds } = require('./lib/slate-core');
const { countPayingCustomers } = require('./lib/slate-pricing');

const SUPABASE_URL = 'https://ilkwsanblbsabtgipbom.supabase.co';

// Which accounts are ours is defined once, in lib/slate-core.js. This file
// used to decide for itself, and so did the launch counter — with the
// result that this endpoint reported the paying-customer figure correctly
// while the code that actually sets the price counted differently.

// Every table is counted the same way, so adding one is a line here.
const TABLES = [
  { key: 'breakdowns',  table: 'breakdowns'  },
  { key: 'schedules',   table: 'schedules'   },
  { key: 'call_sheets', table: 'call_sheets' },
  { key: 'productions', table: 'productions' },
  { key: 'signups',     table: 'users'       },
  { key: 'feedback',    table: 'feedback'    }
];

// Payments are counted by outcome, because the outcomes are what matter.
// "stalled" is the one to watch: money taken, credits not yet added.
// A production's own account of what happened to it. Written by the
// breakdown function: "processing" when the upload begins, "completed" when
// the run finishes and the credit is charged.
//
// This is better evidence than the gap between two tables. A production left
// at "processing" is one filmmaker who uploaded a screenplay and received
// nothing — a thing that happened to someone, not a percentage.
const PRODUCTION_STATES = {
  completed:  ['completed'],
  unfinished: ['processing']
};

const PAYMENT_STATES = {
  succeeded:  ['success'],
  stalled:    ['processing', 'crediting', 'credit_failed', 'unmatched_user'],
  failed:     ['failed'],
  suspicious: ['suspicious']
};

function since(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

// A count that cannot be read returns null rather than failing the whole
// response. One missing table should not blind the automation to the rest.
async function countRows(supabase, table, filter) {
  try {
    let q = supabase.from(table).select('*', { count: 'exact', head: true });
    if (filter && filter.since) q = q.gte('created_at', filter.since);
    if (filter && filter.statuses) q = q.in('status', filter.statuses);
    if (filter && filter.excludeUsers && filter.excludeUsers.length) {
      q = q.not('user_id', 'in', '(' + filter.excludeUsers.join(',') + ')');
    }
    if (filter && filter.onlyUsers && filter.onlyUsers.length) {
      q = q.in('user_id', filter.onlyUsers);
    }
    if (filter && filter.excludeIds && filter.excludeIds.length) {
      q = q.not('id', 'in', '(' + filter.excludeIds.join(',') + ')');
    }
    if (filter && filter.onlyIds && filter.onlyIds.length) {
      q = q.in('id', filter.onlyIds);
    }
    const { count, error } = await q;
    if (error) return null;
    return typeof count === 'number' ? count : null;
  } catch (e) {
    return null;
  }
}

// ── The things that should always be zero ──
//
// Everything above this line is a row count read straight from a table.
// These need two reads compared against each other, which countRows cannot
// express — but the OUTPUT is still only a count, so the rule this file
// lives by holds: no names, no addresses, no titles, no script content.
//
// Reading rows rather than counting them is a deliberate, bounded choice.
// Slate has made 61 paid runs in its lifetime; a cap of 500 is far above
// anything real and far below anything that could make this endpoint slow.
// If that cap is ever reached, truncated says so rather than quietly
// reporting a number that is too low — a monitor that under-reports when it
// is overloaded is worse than no monitor.
async function slateHealthSignals(supabase, windows) {
  const out = { truncated: false };

  const ids = async (table, select, build) => {
    try {
      let q = supabase.from(table).select(select).limit(500);
      q = build ? build(q) : q;
      const { data, error } = await q;
      if (error || !Array.isArray(data)) return null;
      if (data.length >= 500) out.truncated = true;
      return data;
    } catch (e) { return null; }
  };

  // 1. PAID FOR, NOTHING DELIVERED.
  //
  // A production with charged_at set is one a filmmaker was billed for. A
  // breakdown row is the document they were billed FOR. Every production in
  // the first set and not the second is somebody out of pocket.
  //
  // All breakdowns are read, not just this window's: a run can be charged
  // just before midnight and saved just after, and counting that as a
  // failure would cry wolf every night.
  const charged = await ids('productions', 'production_id,created_at',
    q => q.not('charged_at', 'is', null));
  const stored = await ids('breakdowns', 'production_id');

  if (charged && stored) {
    const have = {};
    stored.forEach(r => { if (r.production_id) have[r.production_id] = true; });
    const missing = charged.filter(r => r.production_id && !have[r.production_id]);
    const inWindow = (w) => missing.filter(
      r => r.created_at && r.created_at >= windows[w]).length;
    out.paid_without_document = {
      today: inWindow('today'), week: inWindow('week'),
      month: inWindow('month'), all_time: missing.length
    };
  } else {
    out.paid_without_document = null;
  }

  // 2. A PASS THAT IS NOT RUNNING.
  //
  // storyday records why it gave up in slate_reading.story_days_skipped.
  // An empty value means it ran. Anything else — http_401, a timeout, a
  // refusal — means a breakdown went out without the one continuity key a
  // wardrobe supervisor works from, and nothing on screen looked wrong.
  //
  // Counted by reason, because "31 runs skipped" and "31 runs skipped with
  // http_401" are different problems: the first might be scripts that state
  // their own story days, the second is ours.
  const recent = await ids('breakdowns', 'production_elements,created_at',
    q => q.gte('created_at', windows.month));

  if (recent) {
    const reasons = {};
    let ran = 0, skipped = 0;
    recent.forEach(r => {
      const reading = r.production_elements && r.production_elements.slate_reading;
      if (!reading) return;
      const why = String(reading.story_days_skipped || '').trim();
      if (!why) { ran++; return; }
      skipped++;
      reasons[why] = (reasons[why] || 0) + 1;
    });
    out.story_day = { month_ran: ran, month_skipped: skipped, reasons: reasons };
  } else {
    out.story_day = null;
  }

  // 3. DOES THE LEDGER STILL AGREE WITH THE BALANCE?
  //
  // The credit ledger is record-only to begin with: users.credits_remaining
  // stays the operational number and the ledger is the history beside it.
  // That is the cautious choice, and its one cost is that the two can drift
  // apart without anything noticing — which is the same shape of silence
  // that let thirteen charged-but-undelivered runs sit for six months.
  //
  // So the drift is measured rather than hoped about. For each filmmaker
  // the ledger's deltas should sum to exactly what they hold.
  //
  // null, never 0, when it cannot be read. Before the migration runs this
  // table does not exist and the query fails — "we could not look" and
  // "nothing is wrong" must not arrive looking the same, because a monitor
  // reporting zero while blind is worse than no monitor.
  const ledger = await ids('credit_ledger', 'user_id,delta');
  const holders = await ids('users', 'id,credits_remaining');

  if (ledger && holders) {
    const summed = {};
    ledger.forEach(r => {
      summed[r.user_id] = (summed[r.user_id] || 0) + (Number(r.delta) || 0);
    });
    const drifted = [];
    holders.forEach(u => {
      // A filmmaker with no ledger rows at all is not drift — it is an
      // account the ledger has not reached yet, which is expected until
      // every balance has moved at least once after the migration.
      if (!(u.id in summed)) return;
      const held = Number(u.credits_remaining) || 0;
      if (summed[u.id] !== held) {
        drifted.push({ user: String(u.id).slice(0, 8), ledger: summed[u.id], balance: held });
      }
    });
    out.ledger_drift = {
      users_checked: holders.filter(u => u.id in summed).length,
      disagreements: drifted.length,
      // Named, not just counted: a count sends somebody writing the query
      // by hand at the moment they are least inclined to. Capped, because
      // a systemic fault would otherwise put every filmmaker in an email.
      examples: drifted.slice(0, 10)
    };
  } else {
    out.ledger_drift = null;
  }

  return out;
}

exports.handler = async function (event) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: Object.assign({}, headers, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-ops-key',
      'Access-Control-Allow-Methods': 'GET, OPTIONS' }), body: '' };
  }

  const EXPECTED = process.env.OPS_METRICS_KEY;
  if (!EXPECTED) {
    return { statusCode: 503, headers,
      body: JSON.stringify({ error: 'Metrics are not configured on this deploy.' }) };
  }

  const supplied = (event.headers && (event.headers['x-ops-key'] || event.headers['X-Ops-Key']))
    || (event.queryStringParameters && event.queryStringParameters.key)
    || '';
  if (supplied !== EXPECTED) {
    // Deliberately terse. An endpoint that explains why a key was rejected
    // is an endpoint that helps someone guess the next one.
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
  }

  try {
    const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY;
    if (!SUPABASE_SECRET) {
      return { statusCode: 503, headers, body: JSON.stringify({ error: 'Server configuration error' }) };
    }
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET);

    // Find our own accounts once, then exclude their rows everywhere.
    // If this lookup fails we report internal_ids as null and leave the
    // counts unfiltered rather than silently reporting the wrong thing.
    const found = await internalUserIds(supabase);
    const internalKnown = found !== null;
    const internalIds = found || [];

    const windows = { today: since(0), week: since(7), month: since(30) };
    const out = { generated_at: new Date().toISOString(), windows: Object.keys(windows).concat('all_time') };

    // The users table keys on id, everything else on user_id.
    function scope(internal, table) {
      if (!internalKnown || !internalIds.length) return {};
      const idField = (table === 'users');
      if (internal) return idField ? { onlyIds: internalIds } : { onlyUsers: internalIds };
      return idField ? { excludeIds: internalIds } : { excludeUsers: internalIds };
    }

    async function block(table, internal, extra) {
      const base = Object.assign({}, scope(internal, table), extra || {});
      return {
        today:    await countRows(supabase, table, Object.assign({ since: windows.today }, base)),
        week:     await countRows(supabase, table, Object.assign({ since: windows.week }, base)),
        month:    await countRows(supabase, table, Object.assign({ since: windows.month }, base)),
        all_time: await countRows(supabase, table, base)
      };
    }

    // Headline numbers are CUSTOMERS. Our own testing is reported beside
    // them under "internal", so it is visible but never mistaken for demand.
    const internal = {};
    for (const t of TABLES) {
      out[t.key] = await block(t.table, false);
      internal[t.key] = await block(t.table, true);
    }

    // Productions by what became of them.
    const productionStatus = {}, internalProductionStatus = {};
    for (const state of Object.keys(PRODUCTION_STATES)) {
      const statuses = PRODUCTION_STATES[state];
      productionStatus[state] = await block('productions', false, { statuses });
      internalProductionStatus[state] = await block('productions', true, { statuses });
    }
    out.production_status = productionStatus;
    internal.production_status = internalProductionStatus;

    const payments = {}, internalPayments = {};
    for (const state of Object.keys(PAYMENT_STATES)) {
      const statuses = PAYMENT_STATES[state];
      payments[state] = await block('payments', false, { statuses });
      internalPayments[state] = await block('payments', true, { statuses });
    }
    out.payments = payments;
    internal.payments = internalPayments;

    // ── Completion rate ──
    // A production row is created when a script is uploaded; a breakdown row
    // only when the run finishes and saves. So the gap between them is
    // uploads that never produced a document — failed partway, abandoned, or
    // completed but failed to save.
    //
    // It is the difference between "filmmakers are trying it" and
    // "filmmakers are getting something out of it", and a falling rate is an
    // early warning that nothing else here would show.
    function rate(block) {
      const out = {};
      ['today', 'week', 'month', 'all_time'].forEach(function (w) {
        const started = block.productions && block.productions[w];
        const finished = block.breakdowns && block.breakdowns[w];
        // null, not 0, when either count is unreadable or nothing started:
        // a rate of zero would read as total failure rather than no activity.
        out[w] = (typeof started === 'number' && typeof finished === 'number' && started > 0)
          ? Math.round((finished / started) * 100)
          : null;
      });
      return out;
    }
    out.completion_rate = rate(out);
    internal.completion_rate = rate(internal);

    // ── Silent failures ──
    //
    // On 23 December 2026 four faults were found in one morning. Every one
    // of them was silent, and every one was found by querying this database
    // by hand on a day somebody happened to look:
    //
    //   - Credits charged for breakdowns that were never stored. 13 of 61
    //     paid runs. Six of those in December alone.
    //   - The Story Day pass returned 401 on 31 consecutive runs over four
    //     weeks. It had never once worked in production.
    //   - MailerLite blocked the account; the code kept calling it and every
    //     failure path returned 200, so no welcome email went out and
    //     nothing said so.
    //   - support@missolowo.com had never been routed, while the product
    //     printed it as the address to write to when a run failed.
    //
    // Not one of them raised anything. completion_rate above would have
    // moved on the first, but a rate falling from 95 to 88 reads as noise
    // until you already suspect something.
    //
    // These are counts of things that should be ZERO. A number here is not a
    // trend to interpret; it is a filmmaker who paid for nothing, or a
    // feature that is not running. That is the whole difference between a
    // metric and an alarm.
    out.silent_failures = await slateHealthSignals(supabase, windows);

    out.internal = internal;
    // Honest about its own blind spot: if we could not read the user list,
    // nothing is excluded and the headline numbers include our testing.
    out.internal_accounts_identified = internalKnown ? internalIds.length : null;

    // The launch offer runs on distinct paying customers, so the automation
    // can see how close we are without reading anyone's payment record.
    //
    // Taken from the pricing library, not counted again here. This file used
    // to count it itself, with a comment saying our test purchases must not
    // use up the hundred — and they did, because the pricing library was the
    // one deciding and it had no such rule. Reporting the right number next
    // to code charging on the wrong one is worse than a plain mistake: it
    // reads as proof the rule is kept.
    out.paying_customers = await countPayingCustomers(supabase);
    try {
      const { data } = await supabase.from('payments').select('user_id').eq('status', 'success');
      const seenInternal = {};
      (data || []).forEach(function (r) {
        if (r.user_id && internalIds.indexOf(r.user_id) !== -1) seenInternal[r.user_id] = true;
      });
      internal.paying_customers = Object.keys(seenInternal).length;
    } catch (e) {
      internal.paying_customers = null;
    }

    // Worth an alert on the automation side: money taken, credits not added.
    out.needs_attention = {
      stalled_payments: (payments.stalled && payments.stalled.all_time) || 0,
      suspicious_payments: (payments.suspicious && payments.suspicious.all_time) || 0,
      // Uploads that began today and have not finished. A run takes minutes,
      // so one of these an hour old is a filmmaker who got nothing — and they
      // will not write in to say so.
      unfinished_uploads_today: (productionStatus.unfinished && productionStatus.unfinished.today) || 0
    };

    return { statusCode: 200, headers, body: JSON.stringify(out) };
  } catch (error) {
    return { statusCode: 500, headers,
      body: JSON.stringify({ error: 'Could not read metrics: ' + error.message }) };
  }
};
