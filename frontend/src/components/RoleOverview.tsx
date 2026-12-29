import {useMemo,useState} from 'react';
import {ArrowUpRight,ChevronRight,X,CalendarCheck2,Users,GitPullRequest} from 'lucide-react';
import {useExecutionRead} from '../data/execution';
import type {WorkspaceData, View} from '../types';
import {makeOverview,type OverviewRead,type Signal,type DetailRow} from '../../../shared/planning/overview';
import {Input} from './ui/input';
import '../styles/role-overview.css';

type Props={data:WorkspaceData;onTask:(id:string)=>void;onNavigate:(view:View)=>void};

export default function RoleOverview(props:Props){
  const result=useExecutionRead<OverviewRead>('/planning/overview',true,undefined,{keepVisibleDuringRefresh:true});
  return <DecisionPanel {...props} extra={result.data} loading={result.loading} retry={result.retry}/>;
}

function DecisionPanel({data,onTask,onNavigate,extra,loading,retry}:Props&{extra?:OverviewRead;loading:boolean;retry:()=>unknown}){
  const panel=useMemo(()=>makeOverview(data,extra,new Date()),[data,extra]);
  const [selection,setSelection]=useState('');
  const [inspecting,setInspecting]=useState('');
  const [search,setSearch]=useState('');
  const [limit,setLimit]=useState(15);
  const [group,setGroup]=useState('');
  const {role}=data.me;
  const personal=role==='member';
  const head=role==='head';

  const people=new Map(data.people.map(p=>[p.id,p]));
  const units=new Map(data.departments.map(d=>[d.id,d.name]));
  const label=(id:string)=>units.get(id)??'No department';
  const lookups=new Map(data.tasks.map(t=>[t.id,t]));
  const taskFor=(r:DetailRow)=>r.taskId?lookups.get(r.taskId):undefined;
  const missing=panel.staff?.filter(p=>!p.recordedCapacity).length;

  const next=new Map(panel.next?.map(p=>[p.id,p.remainingHours]));
  const workById=new Map<string,typeof panel.work>();
  for(const t of panel.work){
    for(const id of new Set([t.ownerId,...(t.collaborators??[])])){
      const rows=workById.get(id)??[];
      rows.push(t); workById.set(id,rows);
    }
  }
  const team=panel.staff?.map(p=>{
    const open=workById.get(p.id)??[];
    const risk=open.filter(t=>panel.riskSoon.includes(t));
    const spare=Math.round((p.recordedCapacity-p.remainingHours)*10)/10;
    const call=!p.recordedCapacity?'Set weekly capacity':spare<0?'Reassign '+(-spare)+' h':risk.length?'Check dependencies':'Check availability';
    return {title:p.name,group:label(people.get(p.id)?.departmentId??''),detail:call,person:p,count:open.length,
      tasks:open.map(t=>({...panel.taskRow(t),group:risk.includes(t)?'At risk':'Other work'}))};
  }).sort((a,b)=>((b.person.utilization??-1)-(a.person.utilization??-1)))??[];
  const entries=team.map(p=>({title:p.title,detail:p.detail,group:p.group,action:'workload' as const}));
  const weekly:Signal={label:'Weekly assignments',value:String(entries.length),hint:'This week and next',rows:entries};
  const weeks:Signal[]=panel.trend.map(w=>({label:'Week '+w.from,value:String(w.total),hint:w.accepted+' of '+w.total+' met original deadlines through '+w.to,rows:w.rows}));
  const list=[...panel.cards,...panel.more,weekly,...weeks];
  const selected=list.find(s=>s.label===selection);
  const inspectingPerson=team.find(p=>p.person.id===inspecting);
  const choose=(line?:Signal)=>{
    setInspecting('');setGroup('');setLimit(15);setSearch('');
    setSelection(line?.label??'');
    if(line) requestAnimationFrame(()=>document.querySelector('.sig-panel, .sig-team')?.scrollIntoView({block:'nearest'}));
  };
  const inspection=inspectingPerson?{label:inspectingPerson.title,rows:inspectingPerson.tasks,hint:inspectingPerson.detail} : selected;
  const rows=inspection?.rows??[];
  const groups=Array.from(new Set(rows.flatMap(r=>r.group?[r.group]:[])));
  const results=rows.filter(r=>(!group||r.group===group)&&[r.title,r.detail,r.group].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const go=(row:DetailRow)=>{
    if(row.taskId && lookups.has(row.taskId)) onTask(row.taskId);
    else if(row.action) onNavigate(row.action);
  };
  const sections = [
    { title: 'Delivery & deadlines', Icon: CalendarCheck2, metrics: ['Next 7 days','Overdue tasks','Delivery at risk','Projects at risk','Blocked and overdue'] },
    { title: 'Workload & reviews', Icon: Users, metrics: ['People over capacity','Team workload','Next week','Missing estimates','All reviews'] },
    { title: 'Blockers & changes', Icon: GitPullRequest, metrics: ['Cross-department delays','Blocked or waiting','Deadlines extended','Repeated extensions','Reopened'] },
  ];
  const shortcuts = panel.more.filter(c=>c.label!=='Open commitments');
  const groupsByName = new Map(shortcuts.map(s=>[s.label,s]));
  const assigned = new Set(sections.flatMap(s=>s.metrics));
  const additional = shortcuts.filter(c=>!assigned.has(c.label));
  function shortcut(c:Signal) {
    const muted = ['0','0 h','\u2014'].includes(c.value);
    const hours = c.label==='Team workload' || c.label==='Next week';
    const title = c.label==='Team workload'?'Excess hours this week':c.label==='Next week'?'Excess hours next week':c.label;
    return <button type="button" key={c.label} aria-label={c.label==="Overdue tasks"?"Inspect late tasks: "+c.value:undefined} className="sig-row" onClick={()=>choose(selected===c?undefined:c)}
      aria-expanded={selected===c} title={c.note||c.hint}>
      <span>{title}</span>
      <b data-tone={muted?'muted':c.warn||hours?'attention':'normal'}>{c.value}</b>
      <ChevronRight size={15} aria-hidden="true"/>
    </button>
  }
  const caption=personal?'My priorities':head?'Department priorities':role==='founder'?'Founder priorities':'Executive priorities';
  return <section className="signal-panel" aria-label={caption}>
    <header className="sig-heading">
      <div><h2>{caption}</h2><p>{personal?'Work you own or help with':head?label(data.me.departmentId):'Company-wide'}</p></div>
      {extra ? <span>Updated {new Date(extra.generatedAt).toLocaleTimeString('en-IN',{timeZone:data.company.timezone,hour:'numeric',minute:'2-digit'})}</span>:
        loading?<span>Checking workload…</span>:<button onClick={()=>retry()}>Retry capacity and history</button>}
    </header>
    <div className="sig-cards">
      {panel.cards.map(c=><button type="button" className="sig-card" data-warn={!!c.warn} key={c.label} onClick={()=>choose(selected===c?undefined:c)} aria-pressed={selected===c}>
        <span>{c.label}<ArrowUpRight size={16}/></span><strong>{c.value}</strong><small>{c.hint}</small>
      </button>)}
    </div>
    {personal ? <div className="sig-personal">{shortcuts.map(shortcut)}</div> : (
      <div className="sig-breakdown">
        {sections.map(({title,Icon,metrics})=>{
          const lines=metrics.flatMap(id=>groupsByName.get(id)??[]);
          return <section key={title} aria-label={title}>
            <h3><Icon aria-hidden="true" size={17}/>{title}</h3>
            {lines.map(shortcut)}
          </section>;
        })}
        {!!additional.length&&<div className="sig-additional">{additional.map(shortcut)}</div>}
      </div>
    )}
    {inspection && (selected!==weekly || inspectingPerson) && <section className="sig-panel" aria-label="Metric details">
      <header className="sig-heading"><div>
        {inspectingPerson&&<button type="button" onClick={()=>{setInspecting('');setSearch('');setGroup('');}}>Back to workload</button>}
        <h3>{inspection.label}</h3><p>{inspectingPerson?inspection.hint:selected?.note||inspection.hint}</p></div>
        <button type="button" aria-label="Close metric details" onClick={()=>choose()}><X size={18}/></button></header>
      {rows.length>0 && <div className="sig-controls">
        <Input aria-label="Search metric details" type="search" placeholder="Find tasks, people or departments" value={search} onChange={e=>{setSearch(e.target.value);setLimit(15)}} />
        {groups.length>1&&<select aria-label="Filter metric details" value={group} onChange={e=>{setGroup(e.target.value);setLimit(15)}}>
          <option value="">All groups</option>
          {groups.sort().map(g=><option key={g}>{g}</option>)}
        </select>}
        <span role="status">{results.length} of {rows.length}</span>
      </div>}
      {!results.length && <p className="sig-empty">{rows.length?'No matches. Clear the search or filter.':selected?.value==='—'?'No verified data available.':'Nothing here right now.'}</p>}
      <div className="sig-list">
        {results.slice(0,limit).map((r,i)=>{
          const task=taskFor(r);
          const interactive=!!task||!!r.action;
          return <button className="sig-detail" key={r.taskId??i} disabled={!interactive} onClick={()=>go(r)}>
            <span><strong>{r.title}</strong><small>{r.detail}</small></span><span>{r.group}</span>{interactive?<ChevronRight size={16}/>:null}
          </button>;
        })}
      </div>
      {limit<results.length && <button className="sig-link" onClick={()=>setLimit(n=>n+15)}>Show more results</button>}
      {selected===panel.cards.find(c=>c.label==='Waiting on you')&&<button className="sig-link" onClick={()=>onNavigate('inbox')}>Go to decisions</button>}
    </section>}
    {!personal&&<div className="sig-summary">
      <div className="sig-trend">
        <div className="sig-heading"><div><h3>On-time delivery</h3><p>Original deadlines · last 8 full weeks</p></div></div>
        <div className="sig-bars">
          {panel.trend.map(w=><button type="button" key={w.from} title={w.from+' to '+w.to+' · '+w.accepted+' of '+w.total+' met'} onClick={()=>choose(weeks.find(s=>s.label==='Week '+w.from))}>
            <b>{w.rate===null?'—':w.rate+'%'}</b><span><i style={{height:(w.rate??0)+'%'}}/></span><small>{w.from.slice(5)}</small>
          </button>)}
        </div>
      </div>
      <div className="sig-plan">
        <div className="sig-heading"><div><h3>Weekly capacity</h3><p>Extra hours above each person’s limit</p></div>
          <button type="button" onClick={()=>onNavigate('workload')}>Workload <ArrowUpRight size={14}/></button></div>
        {!panel.staff?<p>Waiting for the weekly plan</p>:<>
          <div className="sig-hours"><span>This week <b>{panel.excess(panel.staff)} h</b></span><span>Next week <b>{panel.excess(panel.next??[])} h</b></span></div>
          <button className="sig-link" onClick={()=>choose(selected===weekly?undefined:weekly)}>View team ({team.length}) · {missing} missing capacity</button>
        </>}
      </div>
    </div>}
    {!personal && (selected===weekly || (head && !selected)) && !inspectingPerson && <details className="sig-team" open={head||selected===weekly}>
      <summary>{head?'Team workload':'Scheduled people'} · {team.length}</summary>
      <div className="sig-list">{team.slice(0,limit).map(p=><button key={p.person.id} className="sig-detail" onClick={()=>{setSelection(weekly.label);setInspecting(p.person.id);setSearch('');setGroup('');}}>
        <span><strong>{p.title}</strong><small>{p.group} · {p.count} open tasks · {p.detail}</small></span>
        <b>{p.person.remainingHours} / {p.person.recordedCapacity||'—'} h</b><span>Next {next.get(p.person.id)??0} h</span><ChevronRight size={14}/>
      </button>)}</div>
      {team.length>limit&&<button className="sig-link" onClick={()=>setLimit(n=>n+15)}>Show more people</button>}
    </details>}
  </section>
}
