"use strict";
const ScoreTimeline = (() => {
  const plot = document.getElementById("scorePlot");
  const hint = document.getElementById("inspectHint"), defaultHint = hint.textContent;
  const top = 26;
  let tempoChart, segments = [], drawn = null, start = 0, span = 8, markers = [];
  let audio;
  const tiles = new Map(), clicks = new Set();
  let nextClick = null;

  // Integrate musical beats so a tempo change between two beats preserves phase.
  function tempo(score) {
    if (score !== tempoChart) {
      segments = [];
      for (const [t,bpm] of score.bpm) {
        if (!(bpm>0)) continue;
        const last = segments.at(-1);
        const beat = last ? last.beat + (t-last.t)*last.bpm/60 : 0;
        if (last?.t === t) segments.pop();
        segments.push({t,bpm,beat});
      }
      tempoChart = score;
    }
    return segments;
  }
  function visitBeats(score, from, to, fn) {
    const parts = tempo(score);
    let lo=0, hi=parts.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(parts[mid].t<=from) lo=mid+1; else hi=mid;
    }
    for(let i=Math.max(0,lo-1); i<parts.length && parts[i].t<to; i++) {
      const {t,bpm,beat}=parts[i], end=Math.min(to,parts[i+1]?.t??Infinity);
      let n=Math.ceil(beat+(Math.max(t,from)-t)*bpm/60-1e-8);
      for(;;n++) {
        const at=t+(n-beat)*60/bpm;
        if(at>=end-1e-8) break;
        if(at>=from-1e-8) fn(at,n);
      }
    }
  }
  function silence() {
    nextClick=null;
    for(const voice of clicks) voice.stop();
    clicks.clear();
  }
  function tick(now) {
    if (!$("metro").checked) return;
    const end=Math.min(chart.duration, now+.12*rate);
    visitBeats(chart,Math.max(nextClick??now,now-.012*rate),end,(at,n)=>{
      const when=Math.max(ctx.currentTime,clockStart+(at-baseTime)/rate);
      const osc=ctx.createOscillator(), gain=ctx.createGain();
      osc.frequency.value=n%4===0?1450:960;
      gain.gain.setValueAtTime(.0001,when);
      gain.gain.exponentialRampToValueAtTime(n%4===0?.16:.105,when+.002);
      gain.gain.exponentialRampToValueAtTime(.0001,when+.034);
      osc.connect(gain).connect(ctx.destination);
      osc.onended=()=>{clicks.delete(osc);osc.disconnect();gain.disconnect();};
      clicks.add(osc);osc.start(when);osc.stop(when+.036);
    });
    nextClick=end;
  }
  function setTrack(value) {
    audio=value;
    hint.textContent=defaultHint;
    tiles.clear();
    drawn=null;
    refresh=true;
  }

  // Keep peaks from every channel. Averaging stereo samples first would cancel
  // transients with opposite polarity. RMS supplies the lighter inner band.
  const binsPerSecond = 256, binsPerTile = binsPerSecond * 4;
  function waveTile(index) {
    if (tiles.has(index)) return tiles.get(index);
    const tile = new Float32Array(binsPerTile * 3);
    const channels = Array.from({length:audio.numberOfChannels}, (_,i)=>audio.getChannelData(i));
    const samplesPerBin = audio.sampleRate / binsPerSecond;
    for (let j=0;j<binsPerTile;j++) {
      const bin=index*binsPerTile+j;
      const begin=Math.floor(bin*samplesPerBin);
      if(begin>=audio.length) break;
      const end=Math.min(audio.length,Math.floor((bin+1)*samplesPerBin));
      let min=0,max=0,power=0;
      for(const channel of channels) {
        for(let k=begin;k<end;k++){
          const sample=channel[k];
          if(sample<min) min=sample;
          if(sample>max) max=sample;
          power+=sample*sample;
        }
      }
      tile[3*j]=min;tile[3*j+1]=max;
      tile[3*j+2]=Math.sqrt(power/Math.max(1,(end-begin)*channels.length));
    }
    if(tiles.size>=32) tiles.delete(tiles.keys().next().value);
    tiles.set(index,tile);
    return tile;
  }
  function wave(c,left,width,height,secondsPerRow) {
    const center=left+width/2, scale=(width-4)/2;
    c.fillStyle="#10251f";c.fillRect(left,top,width,height-top);
    c.fillStyle="#316449";c.fillRect(center,top,1,height-top);
    if(!audio) return;
    for(let y=top;y<height;y++) {
      const t=start+(y-top)*secondsPerRow;
      if(t+secondsPerRow<=0 || t>=audio.duration) continue;
      const begin=Math.max(0,Math.floor(t*binsPerSecond));
      const stop=Math.ceil(Math.min(audio.duration,t+secondsPerRow)*binsPerSecond);
      let min=0,max=0,power=0;
      for(let bin=begin;bin<stop;bin++) {
        const tile=waveTile(Math.floor(bin/binsPerTile)), j=3*(bin%binsPerTile);
        min=Math.min(min,tile[j]);max=Math.max(max,tile[j+1]);
        power+=tile[j+2]**2;
      }
      const rms=Math.sqrt(power/Math.max(1,stop-begin));
      c.fillStyle="#30ae74";
      c.fillRect(center+Math.max(-1,min)*scale,y,(Math.min(1,max)-Math.max(-1,min))*scale,1);
      c.fillStyle="#83edaa";
      const a=Math.max(-rms,min,-1), b=Math.min(rms,max,1);
      c.fillRect(center+a*scale,y,(b-a)*scale,1);
    }
  }

  function render(score,seconds) {
    const w=plot.clientWidth,h=plot.clientHeight,dpr=window.devicePixelRatio||1;
    if(w<16 || h<=top) return;
    span=Number($("inspectSpan").value);
    start=score.start+Math.floor(Math.max(0,Math.min(seconds,score.duration-.000001)-score.start)/span)*span;
    const end=Math.max(start+.001,Math.min(score.duration,start+span));
    const dy=(h-top)/(end-start), y=t=>top+(t-start)*dy;
    $("inspectCursor").style.top=Math.min(h-1,Math.max(top,y(seconds)))+"px";
    if(drawn && drawn.score===score && drawn.start===start && drawn.end===end &&
      drawn.w===w && drawn.h===h && drawn.dpr===dpr) return;
    hint.textContent=defaultHint;
    const waveOnly=w<110, timeWidth=w<195?0:47;
    const waveWidth=waveOnly?w:Math.max(25,Math.round(w*.21)), keysLeft=timeWidth+waveWidth+4;
    const touchWidth=Math.max(30,Math.round(w*.11)), lane=(w-keysLeft-touchWidth)/8;
    const laneX=i=>i===8?w-touchWidth/2:keysLeft+(i+.5)*lane;
    drawn={score,start,end,w,h,dpr,lane,touchWidth};markers=[];
    plot.width=Math.round(w*dpr);plot.height=Math.round(h*dpr);
    const c=plot.getContext("2d");c.scale(dpr,dpr);
    c.fillStyle="#181b24";c.fillRect(0,0,w,h);
    c.font="11px Segoe UI, sans-serif";c.textAlign="center";
    c.fillStyle="#d5dbe3";if(timeWidth)c.fillText("时间",timeWidth/2,17);
    c.fillStyle="#8de4ad";c.fillText("波形",timeWidth+waveWidth/2,17);
    wave(c,timeWidth,waveWidth,h,1/dy);
    for(let i=0;!waveOnly && i<9;i++){
      const xx=laneX(i), width=i===8?touchWidth:lane;
      c.fillStyle=i%2?"#242630":"#1d2029";c.fillRect(xx-width/2,top,width,h-top);
      c.fillStyle="#d6d8e2";c.fillText(i===8?"触区":String(i+1),xx,17);
    }
    c.save();c.beginPath();c.rect(0,top,w,h-top);c.clip();
    let lastLine=-Infinity;
    visitBeats(score,start,end,(at,n)=>{
      const yy=y(at);
      if(yy-lastLine<3 && n%4!==0)return;
      c.fillStyle=n%4===0?"#e6d4ff66":"#ddcfff26";c.fillRect(timeWidth,yy,w-timeWidth,1);
      lastLine=yy;
    });
    const interval=Math.max(.125,2**Math.ceil(Math.log2(34/dy)));
    c.fillStyle="#bfc5d1";
    for(let t=Math.ceil(start/interval)*interval;timeWidth && t<end;t+=interval)
      c.fillText(fmt(t),timeWidth/2,Math.min(h-2,y(t)+10),timeWidth-3);
    let lo=0,hi=score.notes.length,lastPadY=-Infinity;
    while(lo<hi){const m=(lo+hi)>>>1;if(score.endPrefix[m]<start)lo=m+1;else hi=m;}
    for(let i=lo;!waveOnly && i<score.notes.length;i++){
      const n=score.notes[i];if(n.t>end) break;
      const touch=n.kind.startsWith("touch"), key=touch?8:n.key-1;
      if(key<0 || key>8) continue;
      const x=laneX(key), yy=y(n.t);
      c.fillStyle=n.br?"#ff9452":n.each?"#ffce56":touch?"#64d9ee":n.kind==="slide"?"#7dcfe6":"#ff82bb";
      if(n.end>n.t){
        const begin=n.kind==="slide"?n.shoot:n.t;
        if(n.end>start && begin<end)c.fillRect(x+(n.kind==="slide"?3:-2),y(begin),n.kind==="slide"?2:4,Math.max(1,(n.end-begin)*dy));
      }
      if(n.t<start)continue;
      if(n.kind==="star"){
        c.beginPath();c.moveTo(x,yy-5);c.lineTo(x+4,yy);c.lineTo(x,yy+5);c.lineTo(x-4,yy);c.closePath();c.fill();
      } else if(n.kind!=="slide") c.fillRect(x-4,yy-2,8,4);
      if(touch && yy-lastPadY>20){
        c.fillText(n.pad,x,yy+12,touchWidth-2);lastPadY=yy;
      }
      markers.push({x,y:yy,n,width:touch?touchWidth:lane});
    }
    c.restore();
    if(!audio){
      c.save();c.fillStyle="#a6b9ad";c.translate(timeWidth+waveWidth/2,top+60);c.rotate(-Math.PI/2);
      c.fillText("未绑定配乐",0,0);c.restore();
    }
  }
  function locate(e){
    if(!drawn)return null;
    const box=plot.getBoundingClientRect(),px=e.clientX-box.left,py=e.clientY-box.top;
    if(py<top)return null;
    let best=6,note=null;
    for(const m of markers) {
      const delta=Math.abs(py-m.y);
      if(Math.abs(px-m.x)<m.width/2 && delta<best){best=delta;note=m.n;}
    }
    const t=note?.t??(drawn.start+Math.min(1,(py-top)/(box.height-top))*(drawn.end-drawn.start));
    return {t,note};
  }
  function neighbors(dir){
    const now=currentTime(),parts=tempo(chart);
    if(!parts.length) return now+dir*.5;
    const pivot=now+dir*.00001;
    let index=parts.findIndex(s=>s.t>pivot);
    if(index<0)index=parts.length;
    if(!index)return dir>0?parts[0].t:chart.start;
    const active=parts[index-1], phase=active.beat+(pivot-active.t)*active.bpm/60;
    const target=dir>0?Math.ceil(phase):Math.floor(phase);
    let segment=index-1;
    while(segment+1<parts.length && parts[segment+1].beat<=target)segment++;
    while(segment>0 && parts[segment].beat>target)segment--;
    const s=parts[segment];
    return target<0?chart.start:s.t+(target-s.beat)*60/s.bpm;
  }
  function attach(){
    function drawer(open) {
      $("waveDock").classList.toggle("drawerOpen",open);
      if(open) WorkspaceLayout.revealWave();
      $("inspectToggle").setAttribute("aria-expanded",String(open));
      drawn=null; refresh=true;
      if(open) plot.focus({preventScroll:true});
      else $("inspectToggle").focus({preventScroll:true});
    }
    $("inspectToggle").onclick=()=>drawer(!$("waveDock").classList.contains("drawerOpen"));
    $("inspectClose").onclick=()=>drawer(false);
    $("waveDock").addEventListener("keydown",e=>{
      if(e.key==="Escape" && $("waveDock").classList.contains("drawerOpen")) drawer(false);
    });
    new ResizeObserver(()=>{drawn=null;refresh=true;}).observe(plot);
    $("inspectSpan").onchange=()=>{drawn=null;refresh=true;};
    $("inspectPrev").onclick=()=>seek(Math.max(chart.start,start-span));
    $("inspectNext").onclick=()=>seek(Math.min(chart.duration,start+span));
    $("metro").onchange=()=>{silence();if(playing)tick(currentTime());saveSettings();};
    plot.onpointermove=e=>{
      const pos=locate(e);if(!pos){hint.textContent=defaultHint;return;}
      const group=markers.filter(m=>pos.note&&Math.abs(m.n.t-pos.t)<.000001).map(m=>
        m.n.kind==="slide"?m.n.shapes.join(" → "):m.n.kind.startsWith("touch")?m.n.pad:m.n.key+" "+m.n.kind.toUpperCase());
      hint.textContent=fmt(pos.t)+(group.length?"　"+group.join(" / ")+"　·　第 "+pos.note.line+" 行":"　·　点击定位");
    };
    plot.onpointerleave=()=>{hint.textContent=defaultHint;};
    plot.onclick=e=>{const pos=locate(e);if(pos)inspectSeek(pos.t,pos.note);};
    plot.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();inspectSeek(neighbors(["ArrowLeft","ArrowUp"].includes(e.key)?-1:1));
    };
  }
  return {attach,render,setTrack,tick,silence,visitBeats};
})();
