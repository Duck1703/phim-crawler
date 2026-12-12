// Token Vercel này thấy được những team/project nào?
//
//   node scripts/vercel-whoami.mjs

const TOKEN = String(process.env.VERCEL_TOKEN || '').trim();
if (!TOKEN) {
  console.error('thiếu VERCEL_TOKEN');
  process.exit(1);
}

const API = 'https://api.vercel.com';

async function call(path) {
  const res = await fetch(API + path, { headers: { authorization: `Bearer ${TOKEN}` } });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-json */
  }
  return { status: res.status, data, text };
}

const who = await call('/v2/user');
console.log(`user ${who.status}: ${who.data?.user?.username || who.data?.user?.email || who.text.slice(0, 120)}`);

const teams = await call('/v2/teams?limit=50');
console.log(`teams ${teams.status}:`);
for (const team of teams.data?.teams || []) console.log(`  ${team.id}  ${team.slug}  (${team.name})`);

const personal = await call('/v9/projects?limit=100');
console.log(`\nprojects (cá nhân) ${personal.status}: ${(personal.data?.projects || []).length}`);
for (const p of (personal.data?.projects || []).slice(0, 20)) console.log(`  ${p.id}  ${p.name}`);

for (const team of teams.data?.teams || []) {
  const list = await call(`/v9/projects?limit=100&teamId=${team.id}`);
  console.log(`\nprojects (${team.slug}) ${list.status}: ${(list.data?.projects || []).length}`);
  for (const p of (list.data?.projects || []).slice(0, 20)) console.log(`  ${p.id}  ${p.name}`);
}
