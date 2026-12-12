// Chẩn đoán: token Vercel này chạm được những phạm vi nào?
//
//   node scripts/vercel-scope.mjs

const TOKEN = String(process.env.VERCEL_TOKEN || '').trim();
const TEAM = 'team_r5TQ1m3LmrY2viXrE2gxWFUo';
const PROJECT_ID = 'prj_NFwXr4rQMRrPSPdqAUWQqBVsx3oc';
const API = 'https://api.vercel.com';

if (!TOKEN) {
  console.error('thiếu VERCEL_TOKEN');
  process.exit(1);
}

async function probe(label, path, { team } = {}) {
  const u = new URL(API + path);
  if (team) u.searchParams.set('teamId', TEAM);
  const res = await fetch(u, { headers: { authorization: `Bearer ${TOKEN}` } });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-json */
  }
  const brief =
    data?.error?.message ||
    (data?.projects ? `${data.projects.length} project` : null) ||
    (data?.teams ? `${data.teams.length} team` : null) ||
    (data?.name ? data.name : null) ||
    (data?.user ? data.user.username || data.user.email : null) ||
    text.slice(0, 90).replace(/\s+/g, ' ');
  console.log(`${label.padEnd(34)} ${String(res.status).padEnd(4)} ${brief}`);
  return { status: res.status, data };
}

await probe('user (không team)', '/v2/user');
await probe('teams (không team)', '/v2/teams?limit=50');
await probe('projects (không team)', '/v9/projects?limit=100');
await probe('projects (team)', '/v9/projects?limit=100', { team: true });
await probe('project phim-crawler (team)', `/v9/projects/${PROJECT_ID}`, { team: true });
await probe('project phim-crawler (không team)', `/v9/projects/${PROJECT_ID}`);
await probe('deployments (team)', '/v6/deployments?limit=5', { team: true });
