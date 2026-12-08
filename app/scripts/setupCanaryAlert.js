// Sets up the owner alert for canary (honeypot) hits: a Cloud Monitoring
// email notification channel and a log-based alert policy that fires on
// the CRITICAL "welicare-canary" log lines written by functions/canaries.js
// (each hit) and functions/canaryTrap.js (each incident summary).
//
//   npm run canary-alert -- --project welicare --email owner@example.com
//   npm run canary-alert -- --project welicare --email owner@example.com --dry-run
//
// Why Cloud Monitoring rather than code in the functions: it needs no new
// secret or mail provider, keeps working if the functions themselves are
// broken or overloaded, and the alert can't be switched off from inside
// the app. Google sends the email; Monitoring also supports SMS and
// mobile-app channels, which can be added to the policy in the console.
//
// Safe to re-run: an existing channel for the same address and an existing
// policy with the same name are reused/replaced rather than duplicated.
//
// Calls the Monitoring REST API with the service-account key in
// GOOGLE_APPLICATION_CREDENTIALS (see docs/TESTING.md), because the
// gcloud CLI isn't assumed to be installed. That account needs the
// "Monitoring Editor" role on the project.

const path = require('path');
const { requireProject } = require('./requireProject');

const POLICY_NAME = 'Welicare canary hit (possible attacker)';

// One alert per 5 minutes at most (log-match policies require a limit), so
// a flood of hits from one attacker is one email, not hundreds; every hit
// is still in canaryHits and canaryIncidents.
const RATE_LIMIT = '300s';

/** The alert policy body for the Monitoring API. Pure, for --dry-run. */
function buildPolicy(channelName) {
  return {
    displayName: POLICY_NAME,
    combiner: 'OR',
    severity: 'CRITICAL',
    conditions: [
      {
        displayName: 'Canary log line',
        conditionMatchedLog: {
          // The structured lines written with console.error(JSON.stringify(
          // { severity: 'CRITICAL', alert: 'welicare-canary', ... })), which
          // Cloud Run turns into jsonPayload. Probes without a canary use a
          // different tag ("welicare-canary-probe") and never alert.
          filter: 'severity="CRITICAL" AND jsonPayload.alert="welicare-canary"',
          labelExtractors: { ip: 'EXTRACT(jsonPayload.ip)' },
        },
      },
    ],
    alertStrategy: {
      notificationRateLimit: { period: RATE_LIMIT },
      autoClose: '86400s',
    },
    documentation: {
      mimeType: 'text/markdown',
      content: [
        'A planted fake credential (canary) was used. No real user ever uses one, so this is an attacker.',
        '',
        'Already done automatically: the IP is flagged for 24h, any session involved is revoked, the canary is locked.',
        'Read the AI summary and suggested next step in Firestore: canaryIncidents/* (Firebase console).',
        'Full list of hits: canaryHits/*, or `npm run canaries -- list --state --project welicare`.',
        'Wider steps (edge IP block, disabling a real account, taking anything offline) are your call.',
      ].join('\n'),
    },
    notificationChannels: [channelName],
  };
}

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  if (i !== -1) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : null;
}

async function main(argv) {
  const projectId = requireProject(argv);
  const email = argValue(argv, '--email');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error('Please give the address to alert, e.g. --email owner@example.com');
    process.exit(1);
  }
  const placeholderChannel = `projects/${projectId}/notificationChannels/(new)`;
  if (argv.includes('--dry-run')) {
    console.log(JSON.stringify(buildPolicy(placeholderChannel), null, 2));
    return;
  }

  // An access token from the service-account key, through firebase-admin
  // (already installed for the functions) rather than a new dependency.
  const { applicationDefault } = require(
    require.resolve('firebase-admin/app', { paths: [path.join(__dirname, '..', 'functions')] })
  );
  const { access_token: token } = await applicationDefault().getAccessToken();
  const api = async (method, url, body) => {
    const res = await fetch(`https://monitoring.googleapis.com/v3/${url}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new Error(`${method} ${url}: ${res.status} ${JSON.stringify(json.error ?? json)}`);
    return json;
  };
  const parent = `projects/${projectId}`;

  // Reuse an email channel for this address if there already is one.
  const channels = await api('GET', `${parent}/notificationChannels?filter=type%3D%22email%22`);
  let channel = (channels.notificationChannels ?? []).find(
    (c) => c.labels?.email_address === email
  );
  if (!channel) {
    channel = await api('POST', `${parent}/notificationChannels`, {
      type: 'email',
      displayName: `Welicare owner (${email})`,
      labels: { email_address: email },
    });
    console.log(`Created email channel ${channel.name}.`);
  } else {
    console.log(`Using existing email channel ${channel.name}.`);
  }

  // Replace a previous version of the policy rather than adding a second.
  const policies = await api('GET', `${parent}/alertPolicies`);
  const existing = (policies.alertPolicies ?? []).find((p) => p.displayName === POLICY_NAME);
  const policy = buildPolicy(channel.name);
  if (existing) {
    await api('PATCH', existing.name, policy);
    console.log(`Updated alert policy ${existing.name}.`);
  } else {
    const created = await api('POST', `${parent}/alertPolicies`, policy);
    console.log(`Created alert policy ${created.name}.`);
  }
}

if (require.main === module) {
  main(process.argv).catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}

module.exports = { POLICY_NAME, buildPolicy };
