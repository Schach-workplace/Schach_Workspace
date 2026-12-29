import type { PlanningWeek } from './types';
import { budgetUsage } from '../finance/summary';

type Item = {id:string; name:string};
type GoalSignal = Item & {target:number;baseline:number;current:number;unit:string;dueDate:string;ownerId:string};
export type OverviewRead = {
  weeks: PlanningWeek[];
  history: Record<string, {since?:string;reopened:boolean;extensions:number}> | null;
  decisions: {title:string;source:string;id:string;since:string;kind:string}[];
  goals: GoalSignal[];
  generatedAt: string;
};
type SignalTask = {
  id:string; title:string; ownerId:string; reviewerId:string; departmentId?:string; projectId?:string;
  startDate?:string; status:string; priority?:string; collaborators?:string[]; dependencies?:string[];
  dueDate:string; deadlineMode?:string; dueAt?:string; originalDueDate?:string;
  originalDeadlineMode?:string;originalDueAt?:string; completedAt?:string;
  estimatedHours?:number;estimateProvided?:boolean;blockerReason?:string;
};
type Workspace = {
  me:{id:string;role:string;departmentId:string;capacityHours:number};
  company:{timezone:string;currency:string};
  tasks:SignalTask[]; people: (Item & {departmentId:string;active:boolean;capacityHours:number})[];
  departments:Item[]; projects?: (Item & {status?:string;dueDate?:string;departmentId?:string})[];
  financeScope?:string;
  budgets?: (Parameters<typeof budgetUsage>[0] & Item)[];
  expenses?:Parameters<typeof budgetUsage>[1];
};
export type DetailRow = {
  title:string; detail:string; taskId?:string; group?:string; action?:'goals'|'finance'|'inbox'|'workload';
};
export type Signal = {label:string;value:string;hint:string;rows:DetailRow[];note?:string;warn?:boolean};
export const supportedRole = (role:string) => ['member','head','ceo','founder'].includes(role);
const round = (value:number) => Math.round(value*10)/10;
const dayShift = (date:string, days:number) => {
  const d=new Date(date+'T00:00Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
};
const open = (t:SignalTask) => t.status!=='done' && t.status!=='cancelled';
const hours = (value:number) => round(value)+' h';

export function makeOverview(w:Workspace, extra:OverviewRead|undefined, now:Date) {
  const {me}=w;
  const member=me.role==='member', head=me.role==='head', founder=me.role==='founder';
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:w.company.timezone || 'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
  const day=(instant:string) => instant && Number.isFinite(Date.parse(instant)) ? fmt.format(new Date(instant)) : '';
  const today=day(now.toISOString());
  const until=dayShift(today,6);
  const people=new Map((w.people??[]).map(p=>[p.id,p]));
  const teams=new Map((w.departments??[]).map(d=>[d.id,d.name]));
  const name=(id:string)=>people.get(id)?.name || 'Owner unavailable';
  const team=(id?:string)=> teams.get(id || '') || 'Department unavailable';
  const available=new Map(w.tasks.map(t=>[t.id,t]));
  const mine=(t:SignalTask)=>t.ownerId===me.id || !!t.collaborators?.includes(me.id);
  const scope=w.tasks.filter(t=> member ? mine(t) : !head || (!!me.departmentId && t.departmentId===me.departmentId));
  const work=scope.filter(open);
  const due=(t:SignalTask)=>t.deadlineMode==='timed'?day(t.dueAt || ''):t.dueDate;
  const overdue=(t:SignalTask)=>!!due(t) && (t.deadlineMode==='timed'?Date.parse(t.dueAt!)<now.getTime():due(t)<today);
  const waits=new Map<string,SignalTask[]>();
  const unknown=new Set<string>();
  for(const t of work){
    const items:SignalTask[]=[];
    for(const id of t.dependencies ?? []){
      const dep=available.get(id);
      if(!dep) unknown.add(t.id);
      else if(open(dep)) items.push(dep);
    }
    if(items.length)waits.set(t.id,items);
  }
  const blocked=(t:SignalTask)=>t.status==='blocked'||waits.has(t.id);
  const risks=work.filter(t=>overdue(t)||blocked(t));
  const soon=work.filter(t=>due(t)>=today&&due(t)<=until&&!overdue(t));
  const riskSoon=soon.filter(blocked);
  const age=(at?:string)=>{
    if(!at|| !Number.isFinite(Date.parse(at))) return 'Wait start unknown';
    const h=Math.max(0,Math.floor((now.getTime()-Date.parse(at))/3600000));
    return h>=24?Math.floor(h/24)+'d waiting':h+'h waiting';
  };
  function taskRow(t:SignalTask):DetailRow {
    const wait=waits.get(t.id);
    const since=extra?.history?.[t.id]?.since;
    const details=[name(t.ownerId),due(t)?(overdue(t)?'Late · ':'Due ')+due(t):'No deadline'];
    if(t.status==='blocked') details.push(t.blockerReason||'Blocked',age(since));
    if(t.status==='in_review') details.push('Reviewer: '+name(t.reviewerId),age(since));
    if(wait) details.push(...wait.map(p=>'Needs '+p.title+' · '+name(p.ownerId)));
    if(unknown.has(t.id)) details.push('Dependency needs confirmation');
    return {title:t.title,taskId:t.id,group:team(t.departmentId),detail:details.join(' · ')};
  }
  const cards:Signal[]=[], more:Signal[]=[];
  function list(label:string,items:SignalTask[],hint:string):Signal {
    return {label,value:String(items.length),hint,rows:items.map(taskRow),warn:items.length>0};
  }
  const planning=extra?.weeks ?? [];
  const weekly=planning[0]?.people;
  const scoped=(id:string)=>member?id===me.id:!head||people.get(id)?.departmentId===me.departmentId;
  const staff=weekly?.filter(p=>scoped(p.id));
  const overloaded=staff?.filter(p=>p.recordedCapacity>0 && (p.remainingHours>p.recordedCapacity || (p.utilization??0)>100));
  const excess=(rows:NonNullable<typeof staff>)=>round(rows.reduce((n,p)=>n+(p.recordedCapacity>0?Math.max(0,p.remainingHours-p.recordedCapacity):0),0));
  const loadRows=(rows:NonNullable<typeof staff>):DetailRow[]=>rows.map(p=>({
    title:p.name,group:team(people.get(p.id)?.departmentId),action:'workload',
    detail:hours(p.remainingHours)+' planned / '+(p.recordedCapacity>0?hours(p.recordedCapacity)+' capacity':'capacity unavailable')
  }));
  const capacity:Signal={label:'People over capacity',value:overloaded?String(overloaded.length):'—',
    hint:overloaded?hours(excess(overloaded))+' excess this week':'Weekly plan unavailable',rows:loadRows(overloaded??[]),warn:!!overloaded?.length};
  const handoffs=work.filter(t=>waits.get(t.id)?.some(p=>p.departmentId && t.departmentId && p.departmentId!==t.departmentId));
  const delays=list('Cross-department delays',handoffs,'Tasks waiting on another department');
  delays.rows=handoffs.map(t=>{
    const upstream=waits.get(t.id)!.filter(p=>p.departmentId&&p.departmentId!==t.departmentId);
    return {...taskRow(t),group:team(t.departmentId)+' needs '+[...new Set(upstream.map(p=>team(p.departmentId)))].join(', ')};
  });
  const risk=list('Delivery at risk',riskSoon,'Of '+soon.length+' due in 7 days');
  risk.note='Due today through '+until+' and blocked or waiting on unfinished work. Overdue tasks are counted separately.';
  const reviews=work.filter(t=>t.status==='in_review');
  const myReviews=w.tasks.filter(t=>t.status==='in_review' && t.reviewerId===me.id && t.ownerId!==me.id && (!head || t.departmentId===me.departmentId));
  const reviewsForMe=list('Reviews assigned to me',myReviews,head?'Of '+reviews.length+' awaiting review':'Your review queue');
  const commitments=scope.filter(t=>t.status!=='cancelled'&&t.originalDueDate);
  function delivery(offset:number,length:number) {
    const to=dayShift(today,-offset-1),from=dayShift(to,1-length);
    const cohort=commitments.filter(t=>t.originalDueDate!>=from&&t.originalDueDate!<=to);
    const met=(t:SignalTask)=>t.status==='done' && !!t.completedAt && (t.originalDeadlineMode==='timed'
      ?Date.parse(t.completedAt)<=Date.parse(t.originalDueAt||'')
      :!!day(t.completedAt)&&day(t.completedAt)<=t.originalDueDate!);
    const accepted=cohort.filter(met).length;
    return {to,from,accepted,total:cohort.length,rate:cohort.length?Math.round(100*accepted/cohort.length):null,rows:cohort.map(t=>({
      ...taskRow(t),group:met(t)?'On time':'Missed',detail:'Original '+t.originalDueDate+' · '+(met(t)?'On time':t.status==='done'?'Accepted late':'Still open')+' · '+name(t.ownerId)
    }))};
  }
  const current=delivery(0,30),prior=delivery(30,30);
  const reliability:Signal={label:'Original commitments met',value:current.rate===null?'—':current.rate+'%',hint:current.accepted+' of '+current.total+' · last 30 full days',rows:current.rows,
    note:current.from+' to '+current.to+' · Previous 30 days: '+prior.accepted+' of '+prior.total+'. Includes unfinished late work. Cancelled tasks excluded. Based on current records.'};
  const weekday=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7;
  const trend=Array.from({length:8},(_,i)=>delivery(weekday+(7-i)*7,7));
  const critical=risks.filter(t=>t.priority==='critical');
  const projects=(w.projects??[]).filter(p=>p.status==='active' && (!head||p.departmentId===me.departmentId));
  const risky=projects.filter(p=>(p.dueDate&&p.dueDate<today)||critical.some(t=>t.projectId===p.id));
  const projectRisk:Signal={label:'Projects at risk',value:String(risky.length),hint:'Of '+projects.length+' active projects',warn:!!risky.length,
    rows:risky.flatMap(p=>{
      const found=critical.filter(t=>t.projectId===p.id);
      const late=!!p.dueDate&&p.dueDate<today;
      const rows=found.map(t=>({...taskRow(t),group:p.name,detail:(late?'Project overdue · ':'')+taskRow(t).detail}));
      return rows.length?rows:[{title:p.name,group:p.name,detail:'Project overdue · '+p.dueDate}];
    }),note:'Past the project deadline or with a critical task overdue, blocked or waiting on an unfinished dependency.'};
  const decisions=extra?.decisions;
  const decision:Signal={label:'Waiting on you',value:decisions?String(decisions.length):'—',hint:decisions?.length?age(decisions[0].since):decisions?'Reviews and approvals':'Decisions unavailable',
    rows:(decisions??[]).map(d=>({title:d.title,detail:d.kind.replaceAll('_',' ')+' · '+age(d.since),taskId:d.source==='task'?d.id:undefined,action:'inbox'})),warn:!!decisions?.length};
  const finance=w.financeScope==='company' && !head && !member;
  const budgets=finance?(w.budgets??[]).filter(b=>b.status==='active'&&b.startDate<=today&&b.endDate>=today):[];
  const budgetRows:DetailRow[]=[];
  for(const budget of budgets){
    const totals=budgetUsage(budget,w.expenses??[]);
    const excess=totals.usedMinor+totals.pendingMinor-budget.amountMinor;
    if(excess<=0)continue;
    budgetRows.push({title:budget.name,action:'finance',group:team(budget.departmentId),detail:(totals.usedMinor>budget.amountMinor?'Already over':'If pending is approved')+' · '+budget.currency+' '+(excess/100).toLocaleString('en-IN')+' above budget including pending'});
  }
  const budget:Signal={label:'Budgets at risk',value:String(budgetRows.length),hint:'Of '+budgets.length+' active budgets',rows:budgetRows,warn:!!budgetRows.length};
  const goals=extra?.goals.filter(g=>g.dueDate&&g.dueDate<=dayShift(today,29)&&(g.target>=g.baseline?g.current<g.target:g.current>g.target));
  const goal:Signal={label:'Goals below target',value:goals?String(goals.length):'—',hint:'Overdue or due in 30 days',rows:(goals??[]).map(g=>({title:g.name,action:'goals',detail:name(g.ownerId)+' · '+g.current+' / '+g.target+' '+g.unit+' · due '+g.dueDate})),warn:!!goals?.length};
  if(member){
    const dueToday=work.filter(t=>due(t)===today).sort((a,b)=>(a.dueAt||'~').localeCompare(b.dueAt||'~'));
    const self=staff?.find(p=>p.id===me.id);
    const cap=self?self.recordedCapacity:w.me.capacityHours;
    const planned:Signal={label:'My planned hours',value:staff?hours(self?.remainingHours??0):'—',hint:staff?(cap>0?'Of '+hours(cap)+' this week':'Weekly capacity missing'):'Weekly plan unavailable',rows:self?loadRows([self]):[],};
    cards.push({...list('Due today',dueToday,dueToday.filter(t=>t.priority==='critical').length+' critical'),warn:false},
    list('My work at risk',risks,risks.filter(overdue).length+' overdue · '+risks.filter(blocked).length+' blocked or waiting'),planned,
    {...list('Waiting for review',reviews,'Submitted for acceptance'),warn:false});
    more.push(list('Ready to start',work.filter(t=>['todo','backlog'].includes(t.status)&&!overdue(t)&&!blocked(t)&&!unknown.has(t.id)&&(!t.startDate||t.startDate<=today))
    .sort((a,b)=>['critical','high','medium','low'].indexOf(a.priority||'medium')-['critical','high','medium','low'].indexOf(b.priority||'medium')||(due(a)||'9999').localeCompare(due(b)||'9999')).slice(0,5),'Top 5 by priority and due date'),myReviews.length?reviewsForMe:list('Missing estimates',work.filter(t=>!t.estimatedHours&&!t.estimateProvided),'Add estimates for planning'));
  }else if(head){
    cards.push(risk,capacity,reviewsForMe,delays);
    more.push(decision,reliability);
  }else if(founder){
    cards.push(goal,reliability,finance?budget:projectRisk,decision);
    more.push(delays,capacity,risk,...(finance?[projectRisk]:[]));
  }else{
    cards.push(reliability,projectRisk,delays,{...capacity,label:'Excess hours',value:overloaded?hours(excess(overloaded)):'—',hint:overloaded?overloaded.length+' people over capacity':'Weekly plan unavailable'});
    more.push(risk,decision,goal,...(finance?[budget]:[]));
  }
  if(!member){
    more.push(list('Blocked and overdue',risks.filter(t=>blocked(t)&&overdue(t)),'Needs support now'),
      list('Repeated extensions',scope.filter(t=>(extra?.history?.[t.id]?.extensions??0)>1),'2+ recorded in 30 days'),
      list('Reopened',scope.filter(t=>extra?.history?.[t.id]?.reopened),'Recorded in 30 days'));
    if(!extra?.history) for(const item of more) if(['Repeated extensions','Reopened'].includes(item.label)) item.value='—';
  }
  const next=planning[1]?.people.filter(p=>scoped(p.id));
  if(!member){
    for(const [label,rows] of [['Team workload',staff],['Next week',next]] as const){
      more.push({label,value:rows?hours(excess(rows)):'—',hint:'Excess hours · '+(rows?.length??0)+' scheduled',
        rows:loadRows(rows??[]),note:'Only people with scheduled work are listed. Missing hours and unestimated work may affect the totals.'});
    }
    more.push(list('Missing estimates',work.filter(t=>!t.estimatedHours&&!t.estimateProvided),'Open tasks without planned hours'));
    more.push(list('Blocked or waiting',work.filter(blocked),'Includes unfinished dependencies'));
    more.push(list('All reviews',reviews,'Assigned across the team'));
    more.push(list('Next 7 days',soon,'Today through '+until));
    more.push(list('Overdue tasks',work.filter(overdue),'Open past the current deadline'));
    more.push(list('Open commitments',work,'All visible open tasks'));
    more.push(list('Deadlines extended',scope.filter(t=>!!t.originalDueDate && (t.deadlineMode==='timed' && t.originalDeadlineMode==='timed'
      ?Date.parse(t.dueAt||'')>Date.parse(t.originalDueAt||''):t.dueDate>t.originalDueDate!)),'Later than originally agreed'));
    if(unknown.size)more.push(list('Needs confirmation',work.filter(t=>unknown.has(t.id)),'A dependency is unavailable'));
    for(const item of more.filter(item=>item.label==='Repeated extensions')) {
      item.rows=item.rows.map(row=>({...row,detail:extra?.history?.[row.taskId!]?.extensions+' extensions · '+row.detail}));
    }
  }
  if(head&&myReviews.length) reviewsForMe.hint=age(myReviews.map(t=>extra?.history?.[t.id]?.since).filter(Boolean).sort()[0]);
  return {cards,more,trend,staff,next,excess,work,riskSoon,taskRow,blocked,delivery,scope,today,unknown};
}
