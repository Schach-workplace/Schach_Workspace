import { describe, expect, it } from 'vitest';
import { makeOverview,type OverviewRead } from '../../../shared/planning/overview';
import type { Task, WorkspaceData } from '../types';
import example from '../data/sample.json';

const now=new Date('2026-12-29T10:00:00Z');
const base=example.workspaces[0] as unknown as WorkspaceData;
const dataFor=(role:string,tasks:Task[])=>({
  ...base,company:{...base.company,timezone:'Asia/Kolkata'},
  me:{...base.me,id:'me',role,departmentId:'sales'},
  tasks,people:[{...base.me,id:'me',name:'Anil',departmentId:'sales'}],
  departments:[{...base.departments[0],id:'sales',name:'Sales'},{...base.departments[1],id:'design',name:'Design'}],
  budgets:[],expenses:[],projects:[]
});
function one(id:string,patch:Partial<Task>={}):Task{
  return {...base.tasks[0],id,title:id,ownerId:'me',departmentId:'sales',status:'todo',
    dependencies:[],collaborators:[],originalDueDate:'2026-12-25',dueDate:'2026-12-29',
    deadlineMode:'all_day',originalDeadlineMode:'all_day',...patch};
}
const extra:OverviewRead={weeks:[],history:{},decisions:[],goals:[],generatedAt:now.toISOString()};
const view=(role:string,tasks:Task[],more:OverviewRead=extra)=>makeOverview(dataFor(role,tasks),more,now);
describe('Priorities by role',()=>{
  it('counts each open item once, isolates the member and never guesses a missing prerequisite',()=>{
    const mine=view('member',[one('a',{status:'blocked',dueDate:'2026-12-27'}),one('b',{ownerId:'other',collaborators:['me'],dependencies:['unavailable']}),one('c',{ownerId:'other'}),one('d',{status:'cancelled'})]);
    expect(mine.scope.map(t=>t.id)).toEqual(['a','b','d']);
    expect(mine.cards.map(c=>c.value)).toEqual(['1','1','—','0']);
    expect(mine.more[0].rows).toEqual([]);
    expect(mine.cards[1].rows[0].taskId).toBe('a');
  });
  it('handles exact original times, late open work, exclusions, and descending goals',()=>{
    const times={originalDeadlineMode:'timed' as const,originalDueAt:'2026-12-25T10:00:00Z',status:'done' as const};
    const dashboard=view('founder',[one('early',{...times,completedAt:times.originalDueAt}),
      one('late',{...times,completedAt:'2026-12-25T10:00:01Z'}),one('unfinished'),one('removed',{status:'cancelled'})],
      {...extra,goals:[{id:'g',name:'Fewer errors',target:2,baseline:8,current:4,ownerId:'me',dueDate:'2026-12-31',unit:'cases'}]});
    expect(dashboard.cards[0].value).toBe('1');
    expect(dashboard.cards[1].value).toBe('33%');
    expect(dashboard.cards[1].rows).toHaveLength(3);
    expect(dashboard.trend.at(-1)?.to).toBe('2026-12-27');
  });
  it('limits the head to one department and explains an accessible handoff',()=>{
    const dashboard=view('head',[one('Design approval',{departmentId:'design'}),one('Proposal',{dependencies:['Design approval']}),one('Outside',{departmentId:'design',status:'blocked'})]);
    expect(dashboard.scope.map(t=>t.id)).toEqual(['Proposal']);
    expect(dashboard.cards[0].value).toBe('1');
    expect(dashboard.cards[3].rows[0]).toMatchObject({taskId:'Proposal',group:'Sales needs Design'});
    expect(dashboard.cards[3].rows[0].detail).toContain('Design approval');
  });
  it('keeps personal decisions separate from company reviews and checks the seven-day boundary',()=>{
    const x=view('ceo',[one('review',{status:'in_review'}),one('a',{status:'blocked',dueDate:'2027-01-04'}),one('b',{status:'blocked',dueDate:'2027-01-05'})]);
    expect(x.cards).toHaveLength(4);
    expect(x.more.find(s=>s.label==='All reviews')?.value).toBe('1');
    expect(x.more.find(s=>s.label==='Waiting on you')?.value).toBe('0');
    expect(x.riskSoon.map(t=>t.id)).toEqual(['a']);
  });
});
