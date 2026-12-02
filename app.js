// RMTECH Extrusion SCADA Demo — browser-side simulation only.
(() => {
  const $ = id => document.getElementById(id);
  const fmt = (n, d=1) => Number(n).toLocaleString('en-IN',{minimumFractionDigits:d,maximumFractionDigits:d});
  const state = {
    speed:42.8, meters:8420, energy:186.4, power:68.2, voltage:414, pf:.96,
    rpm:78, load:64, vacuum:-.72, water:22.4, cutLength:6, coils:14, kg:10270,
    temps:[178,184,190,192,188], acknowledged:new Set(),
    productionHistory:Array.from({length:24},(_,i)=>34+Math.sin(i/3)*4+Math.random()*4),
    outputHistory:Array.from({length:18},(_,i)=>40+Math.sin(i/2.5)*3+Math.random()*2)
  };
  const assets = [
    {name:'Extruder',sub:'Main extrusion drive',icon:'⚙',value:()=>fmt(state.rpm,0),unit:'RPM',foot:'Motor load',extra:()=>fmt(state.load,0)+'%'},
    {name:'Vacuum Tank',sub:'Calibration & cooling',icon:'◌',value:()=>fmt(Math.abs(state.vacuum),2),unit:'bar vacuum',foot:'Water temp.',extra:()=>fmt(state.water,1)+'°C'},
    {name:'Haul-off',sub:'Traction drive',icon:'⇄',value:()=>fmt(state.speed,1),unit:'m/min',foot:'Drive status',extra:'AUTO'},
    {name:'Cutter',sub:'Automatic cutting',icon:'✂',value:()=>fmt(state.cutLength,2),unit:'m length',foot:'Cycle count',extra:()=>fmt(Math.floor(state.meters/state.cutLength),0)},
    {name:'Winder',sub:'Coiling & stacking',icon:'◉',value:()=>fmt(state.coils,0),unit:'coils',foot:'Winding mode',extra:'AUTO'}
  ];
  let alarms = [
    {time:'09:42:16',level:'critical',asset:'Extruder',desc:'Zone 4 temperature deviation detected',state:'Pending'},
    {time:'09:38:04',level:'warning',asset:'Vacuum Tank',desc:'Vacuum pressure approaching low limit',state:'Pending'},
    {time:'09:21:53',level:'info',asset:'Haul-off',desc:'Line speed reference adjusted to 43 m/min',state:'Acknowledged'}
  ];
  function renderMachines(){
    $('machineGrid').innerHTML=assets.map((a,i)=>`<article class="machine-card"><div class="machine-top"><span class="machine-symbol">${a.icon}</span><span class="machine-status">● RUNNING</span></div><h4>0${i+1} · ${a.name.toUpperCase()}</h4><div class="machine-sub">${a.sub}</div><div class="machine-reading"><strong>${typeof a.value==='function'?a.value():a.value}</strong><small>${a.unit}</small></div><div class="machine-foot"><span>${a.foot}</span><b>${typeof a.extra==='function'?a.extra():a.extra}</b></div></article>`).join('');
  }
  function renderAlarms(){
    const pending=alarms.filter(a=>a.state==='Pending');
    $('navAlarmCount').textContent=pending.length;
    $('criticalCount').textContent=alarms.filter(a=>a.level==='critical'&&a.state==='Pending').length;
    $('warningCount').textContent=alarms.filter(a=>a.level==='warning'&&a.state==='Pending').length;
    $('ackCount').textContent=alarms.filter(a=>a.state==='Acknowledged').length;
    $('alarmPreview').innerHTML=alarms.slice(0,3).map(a=>`<div class="alarm-item"><i class="alarm-mark ${a.level}"></i><div><strong>${a.desc}</strong><small>${a.asset} · ${a.time} · ${a.level.toUpperCase()}</small></div></div>`).join('');
    $('alarmTable').innerHTML=alarms.map(a=>`<tr><td>${a.time}</td><td><span class="severity ${a.level}">${a.level.toUpperCase()}</span></td><td>${a.asset}</td><td>${a.desc}</td><td><span class="${a.state==='Acknowledged'?'ack-state':'pending-state'}">${a.state}</span></td></tr>`).join('');
  }
  function params(target, rows){$(target).innerHTML=rows.map(([k,v])=>`<div class="param-row"><span>${k}</span><b>${v}</b></div>`).join('');}
  function renderProcess(){
    $('tempZones').innerHTML=state.temps.map((v,i)=>`<div class="zone-row"><span>Zone ${i+1}</span><div class="zone-track"><i style="width:${Math.min(100,v/220*100)}%"></i></div><b>${fmt(v,0)}°</b></div>`).join('');
    params('driveParams',[['Screw speed',fmt(state.rpm,0)+' RPM'],['Motor load',fmt(state.load,0)+' %'],['Extruder drive','RUN'],['Heater status','AUTO']]);
    params('vacuumParams',[['Vacuum pressure',fmt(state.vacuum,2)+' bar'],['Water temperature',fmt(state.water,1)+' °C'],['Vacuum pump','RUN'],['Cooling pump','RUN']]);
    params('downstreamParams',[['Line speed',fmt(state.speed,1)+' m/min'],['Cut length',fmt(state.cutLength,2)+' m'],['Cutter cycles',Math.floor(state.meters/state.cutLength).toLocaleString('en-IN')],['Completed coils',state.coils+' nos']]);
  }
  function renderEnergy(){
    $('electricalParams').innerHTML=[['V-RY',state.voltage+' V'],['V-YB',(state.voltage-2)+' V'],['V-BR',(state.voltage+1)+' V'],['Current R','112 A'],['Current Y','109 A'],['Current B','114 A']].map(([k,v])=>`<div class="electrical-cell"><small>${k}</small><b>${v.split(' ')[0]}</b> <em>${v.split(' ')[1]}</em></div>`).join('');
    const shares=[['Extruder',46],['Heaters',28],['Vacuum & cooling',12],['Haul-off',9],['Auxiliaries',5]];
    $('energyBreakdown').innerHTML=shares.map(([n,v])=>`<div class="break-row"><div><span>${n}</span><b>${v}%</b></div><div class="break-track"><i style="width:${v}%"></i></div></div>`).join('');
  }
  function updateNumbers(){
    $('lineSpeed').textContent=fmt(state.speed);$('shiftMeters').textContent=Math.round(state.meters).toLocaleString('en-IN');
    $('energyToday').textContent=fmt(state.energy);$('specificEnergy').textContent=fmt(state.energy/(state.kg||1),2)+' kWh/kg';
    $('productionProgress').style.width=Math.min(100,state.meters/12000*100)+'%';
    $('mimicTemp').textContent=fmt(state.temps.reduce((a,b)=>a+b,0)/5,0)+'°C avg.';
    $('mimicVacuum').textContent=fmt(state.vacuum,2)+' bar';$('mimicSpeed').textContent=fmt(state.speed,1)+' m/min';
    $('mimicCut').textContent=fmt(state.cutLength,2)+' m length';$('mimicCoils').textContent=state.coils+' coils done';
    const set=(id,value)=>{const el=$(id);if(el)el.textContent=value;};
    set('mimicKpiSpeed',fmt(state.speed,1)+' m/min');set('mimicKpiRpm',fmt(state.rpm,0)+' RPM');set('mimicKpiLoad',fmt(state.load,0)+' %');set('mimicKpiOutput',Math.round(state.kg).toLocaleString('en-IN')+' kg');
    set('mimicDetailTemp',fmt(state.temps.reduce((a,b)=>a+b,0)/5,0)+' °C');set('mimicDetailRpm',fmt(state.rpm,0)+' RPM');set('mimicDetailVac',fmt(state.vacuum,2)+' bar');set('mimicDetailWater',fmt(state.water,1)+' °C');set('mimicDetailCut',fmt(state.cutLength,2)+' m');set('mimicDetailCoils',String(state.coils));
    $('prodLength').textContent=Math.round(state.meters).toLocaleString('en-IN');$('avgSpeed').textContent=fmt(state.speed-1.2);
    $('goodOutput').textContent=Math.round(state.kg).toLocaleString('en-IN');$('coilCount').textContent=state.coils;
    $('activePower').textContent=fmt(state.power);$('energyPage').textContent=fmt(state.energy);$('voltage').textContent=Math.round(state.voltage);
    $('powerFactor').textContent=fmt(state.pf,2);
  }
  function drawChart(canvasId,data,labels,color='#39a9ff'){
    const canvas=$(canvasId);if(!canvas)return;const rect=canvas.getBoundingClientRect();const dpr=window.devicePixelRatio||1;
    canvas.width=Math.max(300,rect.width*dpr);canvas.height=Math.max(160,rect.height*dpr);
    const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);const w=canvas.width/dpr,h=canvas.height/dpr;
    const pad={l:35,r:8,t:12,b:25};const cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
    const min=Math.floor(Math.min(...data)-5),max=Math.ceil(Math.max(...data)+5);
    ctx.font='9px DM Mono';ctx.fillStyle='#6f849a';ctx.strokeStyle='#1b3046';ctx.lineWidth=1;
    for(let i=0;i<5;i++){const y=pad.t+ch*i/4;ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(w-pad.r,y);ctx.stroke();ctx.fillText(String(Math.round(max-(max-min)*i/4)),2,y+3);}
    const pts=data.map((v,i)=>({x:pad.l+cw*i/(data.length-1),y:pad.t+ch-(v-min)/(max-min)*ch}));
    const grad=ctx.createLinearGradient(0,pad.t,0,h-pad.b);grad.addColorStop(0,'#2589ff40');grad.addColorStop(1,'#2589ff00');
    ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.lineTo(pts.at(-1).x,h-pad.b);ctx.lineTo(pts[0].x,h-pad.b);ctx.closePath();ctx.fillStyle=grad;ctx.fill();
    ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();
    pts.forEach((p,i)=>{if(i===pts.length-1){ctx.beginPath();ctx.arc(p.x,p.y,3.5,0,Math.PI*2);ctx.fillStyle='#b7e4ff';ctx.fill();}});
    const labs=labels||['-60m','-45m','-30m','-15m','Now'];labs.forEach((l,i)=>{const x=pad.l+cw*i/(labs.length-1);ctx.fillStyle='#6f849a';ctx.fillText(l,x-10,h-7);});
  }
  function charts(){drawChart('productionChart',state.productionHistory,['-60m','-45m','-30m','-15m','Now']);drawChart('outputChart',state.outputHistory,['-50m','-40m','-30m','-20m','-10m','Now']);}
  function tick(){
    state.speed=Math.max(40,Math.min(45,state.speed+(Math.random()-.5)*.65));
    state.rpm=Math.max(74,Math.min(82,state.rpm+(Math.random()-.5)*1.5));
    state.load=Math.max(58,Math.min(72,state.load+(Math.random()-.5)*2));
    state.vacuum=Math.max(-.79,Math.min(-.66,state.vacuum+(Math.random()-.5)*.018));
    state.water=Math.max(21,Math.min(24,state.water+(Math.random()-.5)*.12));
    state.temps=state.temps.map(v=>Math.max(176,Math.min(195,v+(Math.random()-.5)*1.1)));
    state.meters+=state.speed/30;state.energy+=state.power/1800;state.power=67+Math.random()*3.2;
    state.voltage=412+Math.round(Math.random()*4);state.pf=.95+Math.random()*.03;
    state.kg+=state.speed/500;state.coils=Math.floor(state.meters/600);
    state.productionHistory.push(35+state.speed*.2+(Math.random()*3));state.productionHistory.shift();
    state.outputHistory.push(state.speed+(Math.random()*2-1));state.outputHistory.shift();
    updateNumbers();renderMachines();renderProcess();renderEnergy();charts();
  }
  const pageNames={overview:'Plant Overview',mimic:'Extrusion Line Mimic',process:'Process Parameters',production:'Production Analytics',energy:'Energy Monitoring',alarms:'Alarm & Event Log',reports:'Reports Centre'};
  function go(page){
    document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id==='page-'+page));
    document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
    $('pageTitle').textContent=pageNames[page]||'Plant Overview';$('sidebar').classList.remove('open');
    setTimeout(charts,60);
  }
  document.querySelectorAll('.nav-item').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page)));
  document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.goto)));
  $('menuBtn').addEventListener('click',()=>$('sidebar').classList.toggle('open'));
  $('ackAll').addEventListener('click',()=>{alarms=alarms.map(a=>({...a,state:'Acknowledged'}));renderAlarms();});
  $('downloadReport').addEventListener('click',()=>{
    const rows=[['Time','Severity','Asset','Description','State'],...alarms.map(a=>[a.time,a.level,a.asset,a.desc,a.state])];
    const csv=rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\n');
    const blob=new Blob([csv],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='RMTECH-demo-alarm-report.csv';a.click();URL.revokeObjectURL(url);
  });
  function clock(){ $('clock').textContent=new Date().toLocaleTimeString('en-GB'); }
  renderMachines();renderAlarms();renderProcess();renderEnergy();updateNumbers();clock();charts();
  setInterval(clock,1000);setInterval(tick,2000);window.addEventListener('resize',()=>setTimeout(charts,100));
})();