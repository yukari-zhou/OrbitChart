const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {spawnSync} = require("node:child_process");
const app = path.join(__dirname, "../outputs/OrbitChart");
const box = {};
vm.runInNewContext(fs.readFileSync(path.join(app, "ui/achievement.js"), "utf8") + ";this.A=Achievement;", box);
const {at,prepare} = box.A;
function expect(chart, cases) {
  const score = prepare({notes: chart});
  for (const [t, v] of cases) assert.equal(at(score,t), v);
  for (const [t,v] of cases.slice().reverse()) assert.equal(at(score,t), v);
}
expect([], [[-1,0],[0,0],[6,0],[Infinity,0]]);
expect([{t:0,kind:"tap"},{t:1,kind:"tap"},{t:2,kind:"tap"}], [[.9999,33.3333],[1,66.6666],[2,100]]);
expect([{t:-1,kind:"hold",end:.75,br:true},{t:-.75,kind:"touchhold",end:.75},{t:-.5,kind:"tap"}],
  [[-1,0],[-.5001,0],[-.5,12.5],[.7499,12.5],[.75,101],[.749,12.5]]);
expect([
  {kind:"hold",t:0,end:4,ex:true},{kind:"touchhold",t:0,end:5},{kind:"slide",t:2,end:6},
  {kind:"tap",t:0},{kind:"touch",t:1},{kind:"star",t:2},{kind:"tap",t:3,br:true},
  {kind:"slide",t:1,end:6,br:true},
], [[-.01,0],[0,5],[1,10],[2,15],[3,40.5],[4,50.5],[5,60.5],[5.999,60.5],[6,101]]);
expect([{kind:"tap",t:0},{kind:"touchhold",t:3,end:3},{kind:"hold",t:3,end:3}],
  [[0,20],[2.9,20],[3,100]]);
// Compare every point on the largest supported all-Break chart against exact integer division.
const events = Array.from({length:30000}, (_,i)=>({kind:"star",t:i/64,br:true}));
const max = prepare({notes:events});
for (let i=0;i<events.length;i++)
  assert.equal(at(max,events[i].t),Number(1010000n*BigInt(i+1)/30000n)/10000);

const source = "(120){1}1,1$,1x-5[4:1],1!-5[4:1],1?-5[4:1],1-5[4:1]*-6[4:1],1b-5[4:1],1-5b[4:1],1b-5b[4:1],1h[4:2]/Ch[4:1],C/E4/E5,E";
const load=spawnSync(path.join(app,"runtime/python.exe"),["-B","-c",
  "import json,sys;sys.path.insert(0,sys.argv[1]);from chart import build;print(json.dumps(build(sys.argv[2],0)))",
  path.join(app,"app"),source],{encoding:"utf8",windowsHide:true});
assert.equal(load.status,0,load.stderr);
const chart=JSON.parse(load.stdout);
assert.deepEqual(chart.syntax,[]);
const score=prepare(chart), marks=[];
// Award times and units are hand-enumerated directly from the Simai input.
marks.push([0,1],[2,1],[4,1],[5,3],[7,3],[9,3],[10,1],[11,6],[12,5,1],[13,3],[14,1],[15,5,1],[16,5,1],[17,5,1],[18.5,2],[19,2],[20,3]);
const total=marks.reduce((a,m)=>a+BigInt(m[1]),0n), count=4n;
let units=0n,br=0n,prior=0;
for (const [t,w,b] of marks) {
  assert.equal(at(score,t-.000001),prior);
  units+=BigInt(w);br+=BigInt(b||0);
  const fixed=(1000000n*units*count + 10000n*br*total)/(total*count);
  prior=Number(fixed)/10000;assert.equal(at(score,t),prior);
}
assert.equal(prior,101);assert.equal(score.times.length,marks.length);
// Exact result rows for the independently enumerated Simai fixture above.
const {types,indexAt}=box.A;
assert.deepEqual(Array.from(types, type=>type[1]),["TAP","HOLD","TOUCH","SLIDE","BREAK"]);
const cases=[
  [-1,[0,0,0,0,0]], [0,[1,0,0,0,0]], [10,[4,0,0,3,0]],
  [12,[4,0,0,5,1]], [16,[5,0,0,6,3]], [17,[5,0,0,6,4]],
  [20,[5,2,3,6,4]], [18.5,[5,1,0,6,4]], [0,[1,0,0,0,0]]
];
for (const [time, expected] of cases) {
  const offset=indexAt(score,time)*types.length;
  assert.deepEqual(Array.from(score.counts.slice(offset,offset+types.length)),expected);
}
assert.deepEqual(Array.from(score.totals),[5,2,3,6,4]);
assert.equal(score.totals.reduce((sum,n)=>sum+n),chart.notes.length);
// Published chart totals from the LXNS song database, in the HUD's order.
for (const [file, difficulty, expected] of [
  ["00008.txt", 5, [263,14,0,19,6]],       // True Love Song, MASTER
  ["11663.txt", 6, [1100,40,90,70,100]],  // 系ぎて, Re:MASTER
]) {
  const parsed = spawnSync(path.join(app,"runtime/python.exe"),["-B","-c",
    "import json,re,sys;from pathlib import Path;sys.path.insert(0,sys.argv[1]);from chart import build;cells=dict(re.findall(r'(?ms)^&([^=\\r\\n]+)=(.*?)(?=^&|\\Z)',Path(sys.argv[2]).read_text(encoding='utf-8-sig')));notes=build(cells['inote_'+sys.argv[3]])['notes'];print(json.dumps([[n['kind'],n.get('br',False)] for n in notes]))",
    path.join(app,"app"),path.join(app,"library",file),String(difficulty)],{encoding:"utf8",windowsHide:true});
  assert.equal(parsed.status,0,parsed.stderr);
  const notes=JSON.parse(parsed.stdout).map(([kind,br])=>({kind,br,t:0,end:1}));
  assert.deepEqual(Array.from(prepare({notes}).totals),expected);
}
console.log("Checked empty/negative-time/simultaneous/zero-length notes, Hold and TouchHold completion, no-Break cap, clamped precision, rewind, 30,000 exact BigInt references and an imported 11-cell Simai matrix.");
