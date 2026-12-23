// docs/오피넷_공식형식.md에서 확인한 필드와 매개변수.
export const API = {
  base: 'https://www.opinet.co.kr/api/', keyParam: 'code', product: 'B027',
  endpoints: {national: 'avgAllPrice.do', sido: 'avgSidoPrice.do', sigungu: 'avgSigunPrice.do', low: 'lowTop10.do'},
};
export function items(body) {
  const value = body?.RESULT?.OIL;
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  throw new Error('응답 목록 없음');
}
export function gasoline(rows) {
  const row = rows.find(item => item.PRODCD === API.product && Number(item.PRICE) > 0);
  if (!row) throw new Error('휘발유 평균 없음');
  return row;
}
export function station(row) {
  return {
    id: String(row.UNI_ID ?? ''), name: String(row.OS_NM ?? ''),
    brand: String(row.POLL_DIV_CD ?? row.POLL_DIV_CO ?? ''),
    price: Number(row.PRICE), address: String(row.NEW_ADR || row.VAN_ADR || ''),
    x: Number(row.GIS_X_COOR), y: Number(row.GIS_Y_COOR),
  };
}
