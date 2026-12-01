import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource, modelCapacityBindings} from './source-module.mjs';
import * as XLSX from 'xlsx';
import {home, performance, html, button, nodes} from './outage-only-ui-harness.mjs';

const time=loadSource('app/telemetry-time.ts');
const capacity=modelCapacityBindings();
const causes=loadSource('app/api/performance-summary/causes.ts',[],time);
const bindings={...time,...capacity,...causes};
const telemetry=loadSource('app/api/performance-summary/telemetry-events.ts',[],bindings);
const multi=loadSource('app/api/performance-summary/multi-meter.ts',[],bindings);
const coverageView=loadSource('app/api/performance-summary/export-coverage.ts');
const route=loadSource('app/api/performance-summary/route.ts',['buildAnalysis','publicIssue','displayPayload','buildSummary','compactSummary'],{...bindings,...telemetry,...multi});

const equipment=Object.freeze([
  {id:'a',type:'revenue_meter',name:'East POI',acLineLossPercent:'10',transformerLossPercent:'5'},
  {id:'b',type:'revenue_meter',name:'West POI',acLineLossPercent:'20'},
  {id:'tx',type:'transformer',parentId:'b',nameplateKva:'80'},
  {id:'i1',type:'inverter',parentId:'a',acRatedCapacityKw:'100'},
  {id:'i2',type:'inverter',parentId:'a',acRatedCapacityKw:'100'},
  {id:'i3',type:'inverter',parentId:'tx',acRatedCapacityKw:'100'},
  {id:'m3',type:'module_group',parentId:'i3',moduleRatedCapacityW:'500',quantity:200},
].map(a=>({...a,name:a.name||a.id,externalId:a.id,updatedAt:'2026-11-30'})));
const ts=['2025-07-01T12:00:00.000Z','2025-07-01T13:00:00.000Z','2025-07-01T14:00:00.000Z'];
function run(rows, expected=170, assets=equipment, stamps=ts){
  const summary={timezone:'America/New_York',intervalMinutes:60,timestamps:stamps.slice(0,rows.length),
    expectedProduction:rows.map((_,i)=>({timestamp:stamps[i],energyKwh:Array.isArray(expected)?expected[i]:expected})),
    intervalIrradiance:rows.map((_,i)=>({timestamp:stamps[i],averageWm2:500})),
    equipmentProduction:assets.filter(a=>a.type==='revenue_meter'||a.type==='inverter').flatMap(a=>{
      const points=rows.flatMap((row,i)=>row[a.id]==null?[]:[{timestamp:stamps[i],energyKwh:row[a.id]}]);
      return points.length?[{equipmentId:a.id,equipmentName:a.name,equipmentType:a.type,externalId:a.id,source:'interval_energy',readingCount:points.length,intervalProduction:points,dailyProduction:[]}]:[];
    }),dailyProduction:[],totalEnergyKwh:0,latestDate:'',latestDayEnergyKwh:0,readingCount:0,source:'interval_energy'};
  const analysis=route.buildAnalysis(summary,assets);
  return {summary,analysis,issues:analysis.issues.map(route.publicIssue)};
}
const healthy={a:80,b:60,i1:50,i2:50,i3:75};
const off={a:0,b:0,i1:0,i2:0,i3:0};

test('complete measured export sums both boundaries, not inverter data; edit date does not restrict historical analysis',()=>{
  const r=run([healthy]);
  assert.equal(r.summary.totalEnergyKwh,140);
  assert.equal(r.summary.latestDate,'2025-07-01');
  assert.equal(r.summary.exportCoverage.days[0].completeMeasuredIntervals,1);
  assert.equal(r.summary.exportCoverage.days[0].comparableIntervals,1);
  assert.equal(r.issues.length,0,'an ordinary positive deficit does not create an outage');
  assert.equal(run([healthy],170,[...equipment].reverse()).summary.totalEnergyKwh,140);
});

test('branch outage is scoped and unknown; supported site shortfall appears once, not as a branch estimate',()=>{
  const r=run([{...healthy,a:0,i1:0,i2:0}]);
  const branch=r.issues.find(i=>i.equipmentId==='a');
  assert.equal(branch.type,'Partial site outage');
  assert.equal(branch.estimatedLossKwh,null);
  assert.equal(branch.expectedEnergyKwh,null);
  assert.deepEqual(Array.from(branch.affectedEquipment,x=>x.id),['i1','i2']);
  assert.equal(branch.actualEnergyKwh,0);
  assert.equal(r.issues.filter(i=>i.estimatedLossKwh!==null).length,1);
  assert.equal(r.issues.find(i=>i.equipmentType==='site').estimatedLossKwh,110);
  assert.equal(r.analysis.totalLossKwh,110);
});

test('all branches down yields one whole-site finding and one quantified loss ledger',()=>{
  const r=run([off,off]);
  assert.equal(r.issues.length,1);
  assert.equal(r.issues[0].type,'Site outage');
  assert.equal(r.issues[0].equipmentType,'site');
  assert.equal(r.issues[0].estimatedLossKwh,340);
  assert.equal(r.issues[0].evidence.intervalLosses.length,2);
  assert.equal(r.analysis.totalLossKwh,340);
});

test('entirely absent meter and incomplete branch readings preserve only known exports',()=>{
  const r=run([{...healthy,b:undefined,i3:undefined},{...off,b:undefined,i3:undefined}]);
  const day=r.summary.exportCoverage.days[0];
  assert.equal(r.summary.totalEnergyKwh,80);
  assert.equal(day.partialIntervals,2);
  assert.equal(day.comparableIntervals,0);
  assert.equal(r.analysis.totalLossKwh,0);
  assert.ok(r.issues.some(i=>i.equipmentId==='b' && i.type==='Communication issue' && i.productionUnknown));
  assert.ok(r.issues.some(i=>i.equipmentId==='a' && i.type==='Partial site outage'));
  assert.ok(!r.issues.some(i=>i.type==='Site outage'));
});

test('fallback uses full local inverter coverage, local transformer and local losses once',()=>{
  const r=run([{...healthy,b:undefined,i3:98},{...healthy,a:0},{...healthy,a:undefined,i2:undefined}]);
  const day=r.summary.exportCoverage.days[0];
  assert.equal(day.completeEstimatedIntervals,2);
  assert.equal(day.partialIntervals,1);
  assert.equal(day.comparableIntervals,2);
  assert.equal(day.knownExportKwh,80+64+85.5+60+60);
  assert.equal(day.estimatedExportKwh,64+85.5);
  assert.equal(r.analysis.totalLossKwh,0,'communications do not themselves establish loss');
  assert.equal(r.issues.find(i=>i.equipmentId==='b').actualEnergyKwh,64);
  assert.ok(r.issues.some(i=>i.equipmentId==='a'&&i.productionUnknown));
});

test('all telemetry absent is not a physical outage or a zero export',()=>{
  const r=run([{}]);
  assert.equal(r.issues.length,1);
  assert.equal(r.issues[0].type,'Site telemetry outage');
  assert.equal(r.issues[0].actualEnergyKwh,null);
  assert.equal(r.issues[0].estimatedLossKwh,null);
  assert.equal(r.summary.dailyProduction.length,0);
  assert.equal(r.summary.exportCoverage.days[0].unknownIntervals,1);
  assert.equal(r.summary.exportCoverage.days[0].comparableIntervals,0);
  assert.equal(route.compactSummary(r.summary).totalEnergyKwh,null);
  assert.equal(route.compactSummary(r.summary).latestDayEnergyKwh,null);
});

test('a positive inverter outside the branch never rescues a missing or conflicting meter',()=>{
  const loose={id:'loose',type:'inverter',name:'Unassigned',acRatedCapacityKw:'100'};
  const r=run([{...off,b:undefined,i3:undefined,loose:50}],170,[...equipment,loose]);
  assert.equal(r.summary.exportCoverage.days[0].partialIntervals,1);
  assert.equal(r.analysis.totalLossKwh,0);
  assert.equal(r.issues.find(i=>i.equipmentId==='b').actualEnergyKwh,null);
});

test('a missing transformer rating prevents fallback without blocking measured export on either branch',()=>{
  const broken=equipment.map(a=>a.id==='tx'?{...a,nameplateKva:''}:a);
  const r=run([healthy,{...healthy,b:undefined}],170,broken);
  assert.equal(r.summary.totalEnergyKwh,220);
  const day=r.summary.exportCoverage.days[0];
  assert.equal(day.completeMeasuredIntervals,1);
  assert.equal(day.partialIntervals,1);
  assert.equal(day.estimatedExportKwh,0);
  assert.equal(day.comparableExpectedKwh,170);
});

test('XLSX coverage uses analysis-local dates, never compares a partial interval, and preserves unknown vs zero',()=>{
  const r=run([{...healthy,b:undefined,i3:undefined},off,{}],[110,170,190],equipment,
    ['2025-07-02T03:00:00.000Z','2025-07-02T04:00:00.000Z','2025-07-02T05:00:00.000Z']);
  const selected=coverageView.exportCoverageForPeriod(r.summary.exportCoverage,{from:'2025-07-02',through:'2025-07-02'});
  const workbook=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(coverageView.exportCoverageRows(selected,'America/New_York')),'Export coverage');
  const decoded=XLSX.read(XLSX.write(workbook,{type:'buffer'}),{type:'buffer'});
  const rows=XLSX.utils.sheet_to_json(decoded.Sheets['Export coverage'],{header:1});
  assert.deepEqual(rows[6],['Selected period',1,0,0,1,1,0,0,0,0,170]);
  assert.deepEqual(rows[7],['2025-07-02',1,0,0,1,1,0,0,0,0,170]);
  assert.equal(rows.length,8);
  const partial=coverageView.exportCoverageForPeriod(r.summary.exportCoverage,{from:'2025-07-01',through:'2025-07-01'});
  const meta=coverageView.exportCoverageMetadata(partial);
  assert.equal(meta['Known export subtotal (kWh)'],80);
  assert.equal(meta['Partial intervals'],1);
  assert.equal(meta['Expected export on comparable intervals (kWh)'],'Unknown');
});

test('Findings renders date-scoped coverage and exports it through the real button handler',()=>{
  const r=run([{...healthy,b:undefined,i3:undefined},off],[110,170],equipment,
    ['2025-07-02T03:00:00.000Z','2025-07-02T04:00:00.000Z']);
  const data=performance('run',r.issues);
  data.methodology.calculationVersion=30;
  data.summary=route.compactSummary(r.summary);
  const h=home({performance:data,reportRange:{from:'2025-07-01',through:'2025-07-01'}},coverageView);
  const tree=h.render();
  assert.match(html(tree),/Export coverage: 2 revenue meters/);
  assert.match(html(tree),/80 kWh known export subtotal \(incomplete\)/);
  const exportButton=button(tree,'Export XLSX');
  assert.equal(exportButton.props.disabled,false);
  exportButton.props.onClick();
  const book=h.getBook();
  const rows=XLSX.utils.sheet_to_json(book.Sheets['Export coverage'],{header:1});
  assert.deepEqual(rows[7],['2025-07-01',0,0,1,0,0,80,80,0,'Unknown','Unknown']);
  assert.equal(rows.length,8);
  h.state.view='summaries';
  const report=nodes(h.render()).find(n=>n.props?.reportContext)?.props.reportContext;
  assert.equal(report.methodology['Export coverage for reporting period']['Known export subtotal (kWh)'],80);
});
