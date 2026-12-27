// Écoute la sortie réelle de l'application (sans la modifier) : crêtes, clics, trous, premier son.
(() => {
  const code = `class Tap extends AudioWorkletProcessor{
    constructor(){super();this.s={frames:0,peak:0,over:0,clicks:0,gap:0,maxGap:0,first:0,clickAt:[]};this.z=new Float64Array(12);this.e=[];this.acc=0;this.n=0;this.last=-1e9;
      const w=2*Math.PI*12000/sampleRate,c=Math.cos(w);this.f=[.5176,.7071,1.9319].map(q=>{const a=Math.sin(w)/2/q,o=1+a;return[(1+c)/2/o,-(1+c)/o,(1+c)/2/o,-2*c/o,(1-a)/o]});
      this.port.onmessage=e=>{if(e.data==='reset'){const f=this.s.frames;this.s={frames:f,peak:0,over:0,clicks:0,gap:0,maxGap:0,first:0,clickAt:[]}}this.port.postMessage({...this.s,time:currentTime,rate:sampleRate})}}
    process(i){const x=i[0][0];this.s.frames+=128;if(!x){this.s.gap+=128;return true}
      for(let k=0;k<x.length;k++){const v=Math.abs(x[k]);if(v>this.s.peak)this.s.peak=v;if(v>=1)this.s.over++;
        if(v<1e-5){this.s.gap++;if(this.s.gap>this.s.maxGap&&this.s.first)this.s.maxGap=this.s.gap}else{this.s.gap=0;if(!this.s.first&&v>1e-3)this.s.first=currentTime+k/sampleRate}
        let y=x[k];for(let q=0;q<3;q++){const[b0,b1,b2,a1,a2]=this.f[q],z=this.z,j=q*2;const o=b0*y+z[j];z[j]=b1*y-a1*o+z[j+1];z[j+1]=b2*y-a2*o;y=o}
        this.acc+=y*y;if(++this.n===22){this.e.push(Math.sqrt(this.acc/22));this.acc=0;this.n=0;if(this.e.length>61){this.e.shift();const m=[...this.e].sort((a,b)=>a-b)[30],c=this.e[30];
          if(c>8*Math.max(m,1e-6)&&c>2e-4&&this.s.frames-this.last>1e3){this.s.clicks++;this.last=this.s.frames;if(this.s.clickAt.length<50)this.s.clickAt.push(+currentTime.toFixed(2))}}}}
      return true}}
    registerProcessor('tap',Tap)`;
  const taps = new WeakMap();
  const connect = AudioNode.prototype.connect;
  window.__tap = null;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext && !this.__tap) {
      const ctx = this.context;
      let p = taps.get(ctx);
      if (!p) {
        p = ctx.audioWorklet.addModule(window.__tapUrl ?? URL.createObjectURL(new Blob([code], { type: "text/javascript" }))).then(() => {
          const t = new AudioWorkletNode(ctx, "tap", { numberOfOutputs: 0 });
          window.__tap = { ctx, read: (m) => new Promise((r) => ((t.port.onmessage = (e) => r(e.data)), t.port.postMessage(m))) };
          return t;
        });
        taps.set(ctx, p);
      }
      void p.then((t) => connect.call(this, t));
    }
    return connect.call(this, to, ...rest);
  };
  window.__long = { count: 0, max: 0, total: 0 };
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => ((__long.count++), (__long.total += e.duration), (__long.max = Math.max(__long.max, e.duration))))).observe({ entryTypes: ["longtask"] });
  } catch {}
})();
