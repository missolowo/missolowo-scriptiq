// ============================================
// MISSOLOWO SLATE — SAVE FUNCTION
// Netlify Function — Secure Backend
//
// Stores the ASSEMBLED breakdown, the schedule, and call sheets
// against a production. The breakdown is chunked, so the complete
// version only ever exists in the browser — this is where it comes
// back to be stored.
//
// Charges nothing. Saving is not billing. A filmmaker must never
// pay to keep work they have already paid to generate.
//
// Every write is validated against the production row first:
// the production must exist and belong to the caller.
// ============================================
const { createClient } = require('@supabase/supabase-js');
const { slateAuthenticate, slateCanonLanguage, isAdmin, slateChargeCredit }
  = require('./lib/slate-core');

const SUPABASE_URL    = 'https://ilkwsanblbsabtgipbom.supabase.co';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY;

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS'
      },
      body: ''
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*'
  };

  if (!SUPABASE_SECRET) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Missing Supabase key' }) };
  }

  try {
    // user_email and user_id are deliberately NOT read from the body any
    // more. They named who was asking, and a caller does not get to answer
    // that — see slateAuthenticate.
    const { kind, production_id, payload, day_number } = JSON.parse(event.body || '{}');

    if (!production_id) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'No production_id provided' }) };
    }
    if (!payload || typeof payload !== 'object') {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'No payload provided' }) };
    }
    if (['breakdown', 'schedule', 'callsheet', 'details'].indexOf(kind) < 0) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown save kind: ' + kind }) };
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET);

    // ── Who is calling ── verified, not claimed.
    const auth = await slateAuthenticate(event, supabase);
    if (!auth.ok) {
      return { statusCode: auth.status, headers, body: JSON.stringify({ error: auth.error }) };
    }
    const user = auth.user;
    if (!user) {
      // Verified, but no profile row — so they own no production, and the
      // ownership check below would refuse anyway. Say so plainly.
      return { statusCode: 404, headers, body: JSON.stringify({ error: 'Production not found' }) };
    }

    // ── Ownership check: the production must exist and be theirs ──
    // The browser sends the payload, so it could send anything. It
    // cannot, however, write into someone else's production.
    const { data: production } = await supabase
      .from('productions')
      .select('production_id, user_id')
      .eq('production_id', production_id)
      .single();

    if (!production) {
      return { statusCode: 404, headers, body: JSON.stringify({ error: 'Production not found' }) };
    }
    if (production.user_id !== user.id) {
      return { statusCode: 403, headers, body: JSON.stringify({ error: 'This production belongs to another account' }) };
    }

    const now = new Date().toISOString();
    let result;
    let creditsAfter = null;

    // ── BREAKDOWN — the assembled one, replacing the partial chunk save ──
    if (kind === 'breakdown') {
      const scenes = Array.isArray(payload.scenes) ? payload.scenes : [];
      if (!scenes.length) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Breakdown contains no scenes' }) };
      }

      result = await supabase.from('breakdowns').upsert({
        production_id,
        user_id: user.id,
        title: payload.title || 'Untitled Script',
        // Was `|| 'auto'`, which wrote the word "auto" into the database as
        // though it were a language. A row we cannot name is null.
        script_language: slateCanonLanguage(payload.language_detected),
        output_language: 'English',
        scenes,
        character_breakdown: payload.character_breakdown || [],
        outline_schedule: payload.outline_schedule || [],
        production_elements: payload.production_elements || {},
        total_scenes: scenes.length,
        created_at: now
      }, { onConflict: 'production_id' });

      if (!result.error) {
        // ════════════════════════════════════════════════════════════
        // CREDIT CHARGE — here, because here is where the breakdown
        // demonstrably EXISTS
        // ════════════════════════════════════════════════════════════
        //
        // This charge used to live in breakdown.js, on the last chunk,
        // the moment the final AI call returned. That looked right and
        // was not, because breakdown.js never writes a breakdown. It
        // returns one. The browser assembles the chunks and calls THIS
        // function to store it.
        //
        // So between the charge and the storage sat a gap that nobody
        // owned but the filmmaker's phone: a lost response, a closed
        // tab, a sleeping handset, a save that never fired. The credit
        // was gone and nothing existed.
        //
        // Measured on 21 December 2026: thirteen of sixty-one paid runs
        // had stored no breakdown, across seven filmmakers — six of
        // those thirteen in December alone, better than one paid run in
        // four. Two of the seven were production managers who signed up,
        // paid three times each and received nothing either time. One
        // was left at zero credits eleven days later, having never held
        // a single document.
        //
        // Charging here cannot fix a lost response — the filmmaker still
        // has to retry — but it makes the retry free, because nothing
        // was taken the first time.
        //
        // The claim-before-charge order from the old site is kept
        // exactly: charged_at is set by a CONDITIONAL update that only
        // matches a row where it is still null, so it is atomic and two
        // concurrent saves cannot both win it. If this function then
        // dies before the credit is taken, the filmmaker has a stored
        // breakdown nobody charged for. That is still the right
        // direction to be wrong.
        if (!isAdmin(auth.email)) {
          let claimed = false;
          try {
            const { data: won } = await supabase
              .from('productions')
              .update({ charged_at: now, updated_at: now })
              .eq('production_id', production_id)
              .is('charged_at', null)
              .select('production_id');
            claimed = !!(won && won.length);
          } catch (e) {
            // No claim means no charge. An unclaimed charge is the exact
            // fault this block exists to prevent, so a failure here
            // delivers the breakdown free rather than risk charging twice.
            console.error('[Slate] Could not claim the charge for production '
              + production_id + ' — storing without charging: ' + e.message);
            claimed = false;
          }

          if (claimed) {
            const charge = await slateChargeCredit(supabase, user.id);
            if (charge.ok) {
              creditsAfter = charge.balance;

              // ── The ledger ──
              //
              // Written AFTER the credit is taken, and deliberately not
              // guarding it. The ledger is a record, not a gate: if this
              // insert fails, the filmmaker has their breakdown and we
              // have a gap in the history, which is the right way round.
              // Refusing to deliver a paid-for document because an audit
              // row would not write would be a worse product and a worse
              // trade.
              //
              // delta is computed rather than hardcoded to -1, so that a
              // balance moving by anything other than one credit shows up
              // in the ledger as what actually happened instead of what
              // was assumed. balance_before is null when the old balance
              // is not a number — some rows predate the column's default,
              // and the table would rather record "unknown" than a guess.
              try {
                const had = typeof user.credits_remaining === 'number'
                  ? user.credits_remaining : null;
                await supabase.from('credit_ledger').insert({
                  user_id: user.id,
                  production_id,
                  action: 'breakdown_charge',
                  delta: had === null ? -1 : (charge.balance - had),
                  balance_before: had,
                  balance_after: charge.balance,
                  reason: 'Scene breakdown stored'
                });
              } catch (e) {
                // Includes the duplicate-key case, which is not an error
                // worth alarming over: the unique index on production_id
                // is what stops a retried save writing the same charge
                // twice, and it doing its job looks exactly like this.
                console.error('[Slate] Credit taken but not recorded in the '
                  + 'ledger for production ' + production_id + ': ' + e.message);
              }
            } else {
              // The claim is deliberately NOT released. Releasing it
              // would let a re-save charge for a breakdown already
              // stored. Leaving it means this one goes uncharged, which
              // costs us rather than the filmmaker.
              //
              // "insufficient" is the real case: two tabs, one credit.
              // Both passed the guard in breakdown.js before either AI
              // run finished, the first save took the balance to zero,
              // this one found nothing left. The breakdown is already
              // written and is not being taken away again.
              console.error('[Slate] Credit not charged (' + charge.reason
                + ') for production ' + production_id + ' — breakdown stored anyway');
              creditsAfter = (typeof charge.balance === 'number')
                ? charge.balance : user.credits_remaining;
            }
          } else {
            // Already charged on an earlier save of this same production.
            // Re-saving a breakdown must never charge a second time.
            creditsAfter = user.credits_remaining;
          }
        } else {
          creditsAfter = user.credits_remaining;
        }

        await supabase.from('productions').update({
          title: payload.title || 'Untitled Script',
          status: 'completed',
          updated_at: now
        }).eq('production_id', production_id);
      }
    }

    // ── SCHEDULE — one per production, regenerated in place ──
    if (kind === 'schedule') {
      const days = Array.isArray(payload.schedule) ? payload.schedule : [];
      if (!days.length) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Schedule contains no days' }) };
      }

      result = await supabase.from('schedules').upsert({
        production_id,
        user_id: user.id,
        title: payload.title || null,
        start_date: payload.start_date || null,
        shoot_days: days.length,
        schedule_data: payload,
        created_at: now,
        updated_at: now
      }, { onConflict: 'production_id' });

      if (!result.error) {
        await supabase.from('productions').update({ updated_at: now }).eq('production_id', production_id);
      }
    }

    // ── CALL SHEET — one per shoot day, regenerated in place ──
    if (kind === 'callsheet') {
      const day = Number(day_number || payload.shoot_day);
      if (!day || day < 1) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'No valid day_number provided' }) };
      }

      result = await supabase.from('call_sheets').upsert({
        production_id,
        user_id: user.id,
        day_number: day,
        sheet_data: payload,
        created_at: now,
        updated_at: now
      }, { onConflict: 'production_id,day_number' });

      if (!result.error) {
        await supabase.from('productions').update({ updated_at: now }).eq('production_id', production_id);
      }
    }

    // ── DETAILS — what only a human knows ──
    //
    // Locations, weather, crew, parking, catering, the hospital, what was
    // agreed with each actor, and the call times an AD changed by hand.
    // None of it can be read off a screenplay, and until now none of it
    // left the browser it was typed in: a filmmaker who opened the same
    // production on their phone found every field blank.
    //
    // A column on productions rather than a table of its own — the row
    // already exists, already carries user_id, and is already covered by
    // the ownership check above.
    //
    // Last write wins. Two devices editing one production at the same
    // moment, the later save stands. Said plainly rather than hidden
    // behind merge logic nobody asked for.
    if (kind === 'details') {
      result = await supabase
        .from('productions')
        .update({ details: payload, updated_at: now })
        .eq('production_id', production_id)
        .eq('user_id', user.id);
    }

    if (result && result.error) {
      console.error('[Slate] Save failed:', kind, result.error.message);
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          saved: false,
          error: result.error.message,
          details: result.error.details || ''
        })
      };
    }

    // credits_remaining is reported only where it was decided — on a
    // breakdown save. A schedule or call sheet save must never carry a
    // balance, because it never charges one, and a number here would
    // invite a reader to think otherwise.
    const body = { saved: true, kind, production_id };
    if (kind === 'breakdown' && creditsAfter !== null) {
      body.credits_remaining = creditsAfter;
    }
    return { statusCode: 200, headers, body: JSON.stringify(body) };

  } catch (error) {
    console.error('[Slate] Save crash:', error.message);
    return { statusCode: 500, headers, body: JSON.stringify({ saved: false, error: error.message }) };
  }
};
