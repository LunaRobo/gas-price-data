// Korean TM (Bessel) inverse plus geocentric datum shift to WGS84.
const rad=Math.PI/180, a=6377397.155, f=1/299.1528128, e2=2*f-f*f, ep2=e2/(1-e2);
export function fromKatec(x,y) {
  const m0=(y-600000)/0.9999 + meridian(38*rad);
  const mu=m0/(a*(1-e2/4-3*e2**2/64-5*e2**3/256));
  const e1=(1-Math.sqrt(1-e2))/(1+Math.sqrt(1-e2));
  const fp=mu+(3*e1/2-27*e1**3/32)*Math.sin(2*mu)+(21*e1**2/16-55*e1**4/32)*Math.sin(4*mu)+151*e1**3/96*Math.sin(6*mu)+1097*e1**4/512*Math.sin(8*mu);
  const c=ep2*Math.cos(fp)**2, t=Math.tan(fp)**2, n=a/Math.sqrt(1-e2*Math.sin(fp)**2), rr=a*(1-e2)/(1-e2*Math.sin(fp)**2)**1.5, d=(x-400000)/(n*0.9999);
  const lat=fp-(n*Math.tan(fp)/rr)*(d*d/2-(5+3*t+10*c-4*c*c-9*ep2)*d**4/24+(61+90*t+298*c+45*t*t-252*ep2-3*c*c)*d**6/720);
  const lon=128*rad+(d-(1+2*t+c)*d**3/6+(5-2*c+28*t-3*c*c+8*ep2+24*t*t)*d**5/120)/Math.cos(fp);
  const N=a/Math.sqrt(1-e2*Math.sin(lat)**2), X=N*Math.cos(lat)*Math.cos(lon)-146.43, Y=N*Math.cos(lat)*Math.sin(lon)+507.89, Z=N*(1-e2)*Math.sin(lat)+681.46;
  const aw=6378137, ew=0.00669437999014, p=Math.hypot(X,Y); let phi=Math.atan2(Z,p*(1-ew));
  for(let i=0;i<8;i++){ const nw=aw/Math.sqrt(1-ew*Math.sin(phi)**2); phi=Math.atan2(Z+ew*nw*Math.sin(phi),p); }
  return {lat:phi/rad,lng:Math.atan2(Y,X)/rad};
}
function meridian(phi){return a*((1-e2/4-3*e2**2/64-5*e2**3/256)*phi-(3*e2/8+3*e2**2/32+45*e2**3/1024)*Math.sin(2*phi)+(15*e2**2/256+45*e2**3/1024)*Math.sin(4*phi)-35*e2**3/3072*Math.sin(6*phi));}

export function toKatec(lat, lng) {
  const phi = lat*rad;
  const lambda = lng*rad;
  const aw = 6378137;
  const ew = 0.00669437999014;
  const nw = aw/Math.sqrt(1-ew*Math.sin(phi)**2);
  const xw = nw*Math.cos(phi)*Math.cos(lambda)+146.43;
  const yw = nw*Math.cos(phi)*Math.sin(lambda)-507.89;
  const zw = nw*(1-ew)*Math.sin(phi)-681.46;
  const p = Math.hypot(xw,yw);
  let localPhi = Math.atan2(zw,p*(1-e2));
  for(let i=0;i<10;i++) {
    const n = a/Math.sqrt(1-e2*Math.sin(localPhi)**2);
    localPhi = Math.atan2(zw+e2*n*Math.sin(localPhi),p);
  }
  const localLambda = Math.atan2(yw,xw);
  const dl = localLambda-128*rad;
  const n = a/Math.sqrt(1-e2*Math.sin(localPhi)**2);
  const t = Math.tan(localPhi)**2;
  const c = ep2*Math.cos(localPhi)**2;
  const aa = Math.cos(localPhi)*dl;
  const x = 400000+0.9999*n*(aa+(1-t+c)*aa**3/6+(5-18*t+t*t+72*c-58*ep2)*aa**5/120);
  const y = 600000+0.9999*(meridian(localPhi)-meridian(38*rad)+n*Math.tan(localPhi)*(aa**2/2+(5-t+9*c+4*c*c)*aa**4/24+(61-58*t+t*t+600*c-330*ep2)*aa**6/720));
  return {x,y};
}
