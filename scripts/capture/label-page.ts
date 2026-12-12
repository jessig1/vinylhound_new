import type { Labels } from "./labels.ts";

/** Offline page; images/labels stay in the explicitly chosen private directory. */
export function labelPage(labels: Labels) {
  const json = JSON.stringify(labels).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'">
<title>Private capture labels</title><style>
body{font:16px system-ui;margin:24px;max-width:1200px;background:#171717;color:#eee}
button,select,input{font:inherit;margin:4px;padding:8px}canvas{width:min(90vw,800px);height:auto;display:block;cursor:crosshair;touch-action:none;border:1px solid #aaa}
textarea{width:98%;height:300px;font:13px monospace}p{max-width:90ch}#status{color:#ffd36e;white-space:pre-wrap}
</style><h1>Private capture labels</h1>
<p>Click the visible sleeve perimeter in order to draw a convex region. Label the outer jacket separately from inner artwork.
Never guess a corner hidden by a hand. The four visibleCorners entries stay null until explicitly verified in JSON.
No data leaves this page. No label is marked verified automatically.</p>
<p>Edit sessionId, device, background, source, consented, presentations, negatives and verifiedBy in the JSON below.
Presentation endpoints are inclusive retained frame IDs; eligibleFromFrameId is the first usable frame.
Set eligibility to eligible or challenging, heldSequence to true/false, directReplacementOf to an earlier presentation ID or null, and tags to an array.</p>
<input type="file" id="load" accept="application/json"><button id="download">Download labels.json</button>
<div><button id="prev">Previous</button><select id="frame"></select><button id="next">Next</button><span id="info"></span></div>
<canvas id="canvas"></canvas>
<div><button id="clear">Clear drawing</button><button id="outer">Set outer sleeve</button><button id="inner">Add inner artwork</button><button id="copy">Copy previous geometry for review</button><button id="absent">No album</button><button id="unknown">Unknown / reset</button></div>
<label>Clipped <select id="clipped"><option value="unknown">Unknown</option><option value="false">No</option><option value="true">Yes</option></select></label>
<label>Hand occlusion <select id="occlusion"><option value="unknown">Unknown</option><option value="false">No</option><option value="true">Yes</option></select></label>
<p id="status">Draft labels. Downloaded edits must replace the private labels.json before replay.</p>
<button id="apply">Apply JSON edits</button><textarea id="json" spellcheck="false"></textarea>
<script>
let data=${json}, index=0, points=[];
const el=id=>document.getElementById(id), canvas=el('canvas'), ctx=canvas.getContext('2d'), image=new Image();
const status=text=>el('status').textContent=text;
const sync=()=>el('json').value=JSON.stringify(data,null,2);
const active=()=>data.frames[index];
function path(p,color){if(!p||!p.length)return;ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();p.forEach((v,i)=>i?ctx.lineTo(v.x*canvas.width,v.y*canvas.height):ctx.moveTo(v.x*canvas.width,v.y*canvas.height));ctx.closePath();ctx.stroke()}
function paint(){ctx.drawImage(image,0,0);path(active().sleeve,'#00ff99');active().innerArtwork.forEach(p=>path(p,'#00cfff'));path(points,'#ffcc00')}
function show(){points=[];const f=active();el('frame').value=String(index);el('info').textContent='Frame '+f.id+' — '+f.visibility;el('clipped').value=String(f.clipped??'unknown');el('occlusion').value=String(f.handOcclusion??'unknown');image.src='frame-'+f.id+'.png'}
function setup(){el('frame').replaceChildren(...data.frames.map((f,i)=>{const o=document.createElement('option');o.value=i;o.textContent='Frame '+f.id;return o}));index=0;sync();show()}
image.onload=()=>{canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;paint()};
image.onerror=()=>status('Missing PNG. Keep this page next to the initialized frame files.');
canvas.onclick=e=>{const r=canvas.getBoundingClientRect();points.push({x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))});paint()};
el('frame').onchange=()=>{index=+el('frame').value;show()};el('prev').onclick=()=>{index=Math.max(0,index-1);show()};el('next').onclick=()=>{index=Math.min(data.frames.length-1,index+1);show()};
el('clear').onclick=()=>{points=[];paint()};
el('copy').onclick=()=>{if(!index)return;const previous=data.frames[index-1];Object.assign(active(),{sleeve:structuredClone(previous.sleeve),innerArtwork:structuredClone(previous.innerArtwork),visibleCorners:structuredClone(previous.visibleCorners),visibility:previous.visibility,clipped:previous.clipped,handOcclusion:previous.handOcclusion});data.verifiedBy=null;sync();show();status('Copied previous labels. Inspect every boundary and corner against this frame before verification.')};
for(const key of ['outer','inner'])el(key).onclick=()=>{if(points.length<3)return status('Draw at least three visible perimeter points.');active().visibility='visible';if(key==='outer')active().sleeve=points;else active().innerArtwork.push(points);points=[];data.verifiedBy=null;sync();paint();status('Geometry saved. Set clipping and hand occlusion. CLI validates convexity before scoring.')};
for(const key of ['absent','unknown'])el(key).onclick=()=>{Object.assign(active(),{visibility:key,sleeve:null,innerArtwork:[],visibleCorners:[null,null,null,null],clipped:null,handOcclusion:null});data.verifiedBy=null;sync();show()};
for(const [control,key] of [['clipped','clipped'],['occlusion','handOcclusion']])el(control).onchange=()=>{active()[key]=el(control).value==='unknown'?null:el(control).value==='true';data.verifiedBy=null;sync()};
function apply(value){if(value.format!=='vinylhound-capture-labels-v1'||!Array.isArray(value.frames)||!value.frames.length)throw Error('Not a capture labels file');data=value;setup()}
el('apply').onclick=()=>{try{apply(JSON.parse(el('json').value));status('JSON applied; CLI validation is required.')}catch(e){status(e.message)}};
el('load').onchange=async()=>{try{apply(JSON.parse(await el('load').files[0].text()));status('Loaded labels; PNG frame IDs must match this directory.')}catch(e){status(e.message)}};
el('download').onclick=()=>{try{apply(JSON.parse(el('json').value));const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='labels.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status('Save as labels.json in this private directory. D02 CLI will validate it.')}catch(e){status(e.message)}};
setup();
</script></html>`;
}
