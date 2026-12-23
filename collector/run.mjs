import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {API, items, gasoline, station} from './opinet-format.mjs';
import {fromKatec} from './katec.mjs';

export const koreaDay = date => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = async file => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch { return null; }
};
async function atomic(file, value) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  const temporary = `${file}.tmp-${process.pid}`;
  await fs.writeFile(temporary, JSON.stringify(value, null, 2), 'utf8');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.rename(temporary, file);
      return;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 4) throw error;
      await wait(25 * (attempt + 1));
    }
  }
}
function sanitize(message, key) {
  let text = String(message);
  if (key) text = text.replaceAll(key, '[가림]');
  return text.replace(/\b(certkey|code)=[^&\s)]+/gi, "$1=[가림]");
}
async function acquireLock(file) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await fs.open(file, 'wx');
      await handle.writeFile(String(process.pid));
      await handle.close();
      return async () => fs.rm(file, {force: true});
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = Number((await fs.readFile(file, 'utf8').catch(() => '')).trim());
      if (!owner) {
        const age = Date.now() - (await fs.stat(file)).mtimeMs;
        if (age < 30000) {
          if (attempt === 0) { await wait(100); continue; }
          throw new Error('다른 자료 받기가 실행 중입니다');
        }
      }
      let alive = false;
      try { if (owner > 0) { process.kill(owner, 0); alive = true; } }
      catch (check) { if (check.code !== 'ESRCH') alive = true; }
      if (alive) throw new Error('다른 자료 받기가 실행 중입니다');
      await fs.rm(file, {force: true});
    }
  }
  throw new Error('잠금을 만들 수 없습니다');
}
function tradeBasis(value) {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text)) throw new Error('전국 기준 날짜 없음');
  const basis = `${text.slice(0,4)}-${text.slice(4,6)}-${text.slice(6,8)}`;
  if (koreaDay(new Date(`${basis}T12:00:00+09:00`)) !== basis) {
    throw new Error('전국 기준 날짜 오류');
  }
  return basis;
}
function planTable(sidoCount, regionCount, remaining) {
  const rows = [
    {item: '전국 평균', calls: 1}, {item: '시도 평균', calls: 1},
    {item: '시군구 평균', calls: sidoCount}, {item: '지역별 최저가', calls: regionCount},
  ];
  return {rows, expected: rows.reduce((sum, row) => sum + row.calls, 0), remaining};
}

export async function run(options = {}) {
  const {out, mock, plan = false, now = new Date(), key = process.env.OPINET_KEY,
    fetcher = fetch, limit = 290} = options;
  const stateDir = options.state ?? (out ? `${out}.state` : null);
  const stateFile = stateDir ? path.join(stateDir, 'collector-state.json') : null;
  const today = koreaDay(now);
  if (plan) {
    const previousState = stateFile ? await read(stateFile) : null;
    const calls = previousState?.day === today ? previousState.calls : 0;
    const known = stateDir ? await read(path.join(stateDir, 'regions.json')) : null;
    return planTable(known?.sidos?.length ?? 16, known?.regions?.length ?? 250,
      Math.max(0, limit - calls));
  }
  if (!out) throw new Error('--out 폴더가 필요합니다');
  if (!mock && !key) throw new Error('OPINET_KEY 환경 변수가 필요합니다');
  const release = await acquireLock(path.join(stateDir, 'collector.lock'));
  try {
    const previousState = await read(stateFile);
    const state = previousState?.day === today ? previousState
      : {day: today, calls: 0, summary: {}, averages: {}, done: []};
    return await collect({out, mock, now, key, fetcher, limit, stateDir, stateFile, state});
  } finally { await release(); }
}

async function collect(context) {
  const {out, mock, now, key, fetcher, limit, stateDir, stateFile, state} = context;
  const oldIndex = await read(path.join(out, 'index.json'));
  if (oldIndex && !!oldIndex.mock !== !!mock) {
    throw new Error('가짜 자료와 실제 자료의 출력 폴더를 분리하세요');
  }
  if (state.mock !== undefined && state.mock !== !!mock) {
    throw new Error('가짜 자료와 실제 자료의 상태 폴더를 분리하세요');
  }
  state.mock = !!mock;
  let lastCall = 0;
  let consecutiveFailures = 0;
  const issues = [];
  const saveState = () => atomic(stateFile, state);
  async function request(kind, params = {}, id = '') {
    if (state.calls >= limit) throw new Error('하루 호출 상한');
    if (consecutiveFailures >= 5) throw new Error('연속 실패 5회로 중단');
    if (!mock) {
      await wait(Math.max(0, 500 - (Date.now() - lastCall)));
      lastCall = Date.now();
    }
    state.calls++;
    await saveState();
    try {
      let response;
      if (mock) {
        const file = path.join(mock, `${kind}${id ? `-${id}` : ''}.json`);
        response = JSON.parse(await fs.readFile(file, 'utf8'));
      } else {
        const url = new URL(API.endpoints[kind], API.base);
        url.searchParams.set(API.keyParam, key);
        url.searchParams.set('out', 'json');
        if (kind !== 'national') url.searchParams.set('prodcd', API.product);
        for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
        const result = await fetcher(url);
        if (!result.ok) throw new Error(`HTTP ${result.status}`);
        response = await result.json();
      }
      const rows = items(response);
      if (kind !== 'low' && rows.length === 0) throw new Error('빈 응답 목록');
      if (rows.length && kind !== 'low') consecutiveFailures = 0;
      return rows;
    } catch (error) {
      consecutiveFailures++;
      throw new Error(`${kind} 자료 실패: ${sanitize(error.message, key)}`);
    }
  }
  let national = state.summary.national ?? oldIndex?.national ?? null;
  let basis = state.summary.basis ?? oldIndex?.basis ?? null;
  if (!state.summary.national) {
    try {
      const oil = gasoline(await request('national'));
      national = {avg: Number(oil.PRICE)};
      basis = tradeBasis(oil.TRADE_DT);
      state.summary.national = national;
      state.summary.basis = basis;
      state.summary.collectedAt = now.toISOString();
      await saveState();
    } catch (error) {
      if (!error.message.startsWith('national 자료 실패:')) consecutiveFailures++;
      issues.push(sanitize(error.message, key));
    }
  }
  let sidos = state.summary.sidos ?? oldIndex?.sidos ?? [];
  if (!state.summary.sidos && consecutiveFailures < 5 && state.calls < limit) {
    try {
      const rows = await request('sido');
      sidos = rows.filter(row => row.PRODCD === API.product)
        // 실제 응답에는 코드 00 '전국'이 섞여 온다. 시·도가 아니므로 뺀다.
        .filter(row => row.SIDOCD && String(row.SIDOCD) !== '00' && row.SIDONM && Number(row.PRICE) > 0)
        .map(row => ({code: String(row.SIDOCD), name: String(row.SIDONM), avg: Number(row.PRICE)}));
      if (!sidos.length) throw new Error('휘발유 시도 평균 없음');
      state.summary.sidos = sidos;
      await saveState();
    } catch (error) {
      if (!error.message.startsWith('sido 자료 실패:')) consecutiveFailures++;
      issues.push(sanitize(error.message, key));
    }
  }
  const cached = await read(path.join(stateDir, 'regions.json'));
  if (cached && !!cached.mock !== !!mock) {
    throw new Error('가짜 자료와 실제 자료의 상태 폴더를 분리하세요');
  }
  const averageByCode = new Map();
  for (const rows of Object.values(state.averages)) {
    for (const region of rows) averageByCode.set(region.code, region);
  }
  const sidoList = sidos.length ? sidos : cached?.sidos ?? [];
  for (const sido of sidoList) {
    if (state.averages[sido.code] || state.calls >= limit || consecutiveFailures >= 5) continue;
    try {
      const rows = await request('sigungu', {sido: sido.code}, sido.code);
      const regions = rows.filter(row => row.PRODCD === API.product)
        .filter(row => row.SIGUNCD && row.SIGUNNM && Number(row.PRICE) > 0)
        .map(row => ({code: String(row.SIGUNCD), sidoCode: sido.code,
          name: String(row.SIGUNNM), avg: Number(row.PRICE)}));
      if (!regions.length) throw new Error('휘발유 시군구 평균 없음');
      state.averages[sido.code] = regions;
      for (const region of regions) averageByCode.set(region.code, region);
      await saveState();
    } catch (error) {
      if (!error.message.startsWith('sigungu 자료 실패:')) consecutiveFailures++;
      issues.push(sanitize(error.message, key));
    }
  }
  const regions = [...averageByCode.values()];
  const allByCode = new Map((cached?.regions ?? []).map(region => [region.code, region]));
  for (const region of regions) allByCode.set(region.code, region);
  const allRegions = [...allByCode.values()];
  if (allRegions.length) await atomic(path.join(stateDir, 'regions.json'),
    {sidos: sidoList, regions: allRegions, mock: !!mock});
  const oldRegion = new Map((oldIndex?.regions ?? []).map(row => [row.code, row]));
  const candidates = regions.filter(row => !state.done.includes(row.code));
  for (const region of candidates) {
    if (!oldRegion.has(region.code)) {
      const file = await read(path.join(out, 'region', `${region.code}.json`));
      if (file) oldRegion.set(region.code, file);
    }
  }
  candidates.sort((left, right) => {
    const a = oldRegion.get(left.code)?.collectedAt ?? '';
    const b = oldRegion.get(right.code)?.collectedAt ?? '';
    return a.localeCompare(b) || left.code.localeCompare(right.code);
  });
  const failures = [];
  async function collectRegion(region) {
    const file = path.join(out, 'region', `${region.code}.json`);
    const previous = await read(file);
    const rows = await request('low', {prodcd: API.product, area: region.code, cnt: 20}, region.code);
    // 평균 가격이 있는 지역은 주유소가 적어도 한 곳 있다. 빈 목록은 한도 초과 같은 오류로 보고 어제 자료를 지킨다.
    if (!rows.length) {
      consecutiveFailures++;
      throw new Error(`${region.code}: 평균은 있는데 주유소 목록이 비어 있음`);
    }
    const stations = [];
    for (const row of rows) {
      const item = station(row);
      const position = fromKatec(item.x, item.y);
      const valid = item.id && item.name && item.address.trim()
        && item.price > region.avg / 2 && item.price < region.avg * 2
        && position.lat >= 33 && position.lat <= 39
        && position.lng >= 124 && position.lng <= 132;
      if (!valid) { issues.push(`${region.code}: 이상한 주유소 값 제외`); continue; }
      stations.push({id: item.id, name: item.name, brand: item.brand,
        price: item.price, address: item.address, lat: position.lat, lng: position.lng});
    }
    if (!stations.length) {
      consecutiveFailures++;
      throw new Error(`${region.code}: 유효한 주유소가 없음`);
    }
    consecutiveFailures = 0;
    const date = koreaDay(now);
    const history = [...(previous?.history ?? []).filter(row => row.date !== date),
      {date, avg: region.avg}].sort((a, b) => a.date.localeCompare(b.date)).slice(-8);
    const data = {code: region.code, name: region.name, collectedAt: now.toISOString(),
      avg: region.avg, stations: stations.sort((a,b) => a.price-b.price).slice(0,20),
      history, mock: !!mock};
    await atomic(file, data);
    state.done.push(region.code);
    await saveState();
  }
  for (const region of candidates) {
    if (state.calls >= limit || consecutiveFailures >= 5) break;
    try { await collectRegion(region); }
    catch (error) { issues.push(sanitize(error.message, key)); failures.push(region); }
  }
  for (const region of failures) {
    if (state.calls >= limit || consecutiveFailures >= 5) break;
    try { await collectRegion(region); }
    catch (error) { issues.push(sanitize(error.message, key)); }
  }
  const summaryRegions = [];
  for (const region of allRegions) {
    const file = await read(path.join(out, 'region', `${region.code}.json`));
    const validCoordinates = (file?.stations ?? [])
      .filter(item => Number.isFinite(item.lat) && Number.isFinite(item.lng));
    const lat = validCoordinates.length
      ? validCoordinates.reduce((sum, item) => sum + item.lat, 0) / validCoordinates.length : null;
    const lng = validCoordinates.length
      ? validCoordinates.reduce((sum, item) => sum + item.lng, 0) / validCoordinates.length : null;
    summaryRegions.push({code: region.code, sidoCode: region.sidoCode, name: region.name,
      avg: file?.avg ?? null, count: file?.stations?.length ?? 0,
      ok: !!file && state.done.includes(region.code), collectedAt: file?.collectedAt ?? null,
      lat, lng});
  }
  const index = {version: 1, product: 'gasoline', collectedAt: state.summary.collectedAt ?? oldIndex?.collectedAt ?? null,
    basis, source: '오피넷(한국석유공사)', national, sidos: sidoList,
    regions: summaryRegions, calls: state.calls, mock: !!mock};
  await atomic(path.join(out, 'index.json'), index);
  await atomic(path.join(stateDir, 'issues.json'), {date: koreaDay(now), issues, mock: !!mock});
  return {calls: state.calls, regions: summaryRegions.length,
    updated: state.done.length, issues: issues.length};
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argument = name => {
    const index = process.argv.indexOf(name);
    return index < 0 ? null : process.argv[index + 1];
  };
  run({out: argument('--out'), state: argument('--state'), mock: argument('--mock'),
    plan: process.argv.includes('--plan')})
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(sanitize(error.message, process.env.OPINET_KEY)); process.exitCode = 1; });
}
