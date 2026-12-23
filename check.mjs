// 오늘 받은 동네가 너무 적으면 실패로 끝내 알림이 가게 한다. 가격 파일은 이미 저장된 뒤라 어제 값은 남는다.
import { readFileSync } from 'node:fs';
import { koreaDay } from './collector/run.mjs';

const index = JSON.parse(readFileSync(new URL('./docs/index.json', import.meta.url), 'utf8'));
const today = koreaDay(new Date());
const fresh = index.regions.filter(region => region.collectedAt && koreaDay(new Date(region.collectedAt)) === today).length;
console.log(`오늘 받은 동네 ${fresh}곳 / 전체 ${index.regions.length}곳, 부른 횟수 ${index.calls}번`);
if (index.mock || index.regions.length < 200 || fresh < index.regions.length * 0.9) {
  console.error('받은 동네가 부족합니다.');
  process.exit(1);
}
