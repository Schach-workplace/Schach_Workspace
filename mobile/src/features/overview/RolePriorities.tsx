import { useMemo, useState } from "react";
import { router } from "expo-router";
import { makeOverview, supportedRole, type OverviewRead, type DetailRow } from "../../../../shared/planning/overview";
import { useExecutionRead } from "../../execution";
import { ListRow } from "../../ui/ListRow";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import type { WorkData } from "../shell/workspaceTypes";

type Props = { work: WorkData; now: Date; openTask: (id:string)=>void };

export function RolePriorities(props: Props) {
  const {work} = props;
  if (!supportedRole(work.me.role)) return null;
  return <LivePriorities key={JSON.stringify([work.company.id,work.me.id,work.readBasis])} {...props}/>;
}

function LivePriorities({work,now,openTask}:Props) {
  const result = useExecutionRead<OverviewRead>("/planning/overview");
  const extra = result.ready ? result.data : undefined;
  const model = useMemo(()=>makeOverview(work,extra,now),[work,extra,now]);
  const [selected,setSelected] = useState("");
  const [showAll,setShowAll] = useState(false);
  const member = work.me.role === "member";
  const current = [...model.cards,...model.more].find(item=>item.label===selected);

  function open(row:DetailRow){
    const params = {company:work.company.id};
    if(row.taskId && work.tasks.some(task=>task.id===row.taskId)) return openTask(row.taskId);
    if(row.action==="workload") router.push({pathname:"/workload",params});
    if(row.action==="goals") router.push({pathname:"/goals",params});
    if(row.action==="finance") router.push({pathname:"/finance",params});
    if(row.action==="inbox") router.push({pathname:"/(tabs)/inbox",params});
  }
  const title = member ? "My priorities" : work.me.role==="head" ? "Department priorities" :
    work.me.role==="founder" ? "Founder priorities" : "Executive priorities";
  return <>
    <SectionTitle title={title} end={<TextButton label={showAll?"Less":"More"} spokenLabel="More indicators"
      onPress={()=>{setShowAll(!showAll);setSelected("")}}/>}/>
    {current ? <>
      <ListRow first title={current.label+" ("+current.value+")"} second={current.note||current.hint}
        trail="Back" onPress={()=>setSelected("")}/>
      <Rows key={current.label} rows={current.rows} onOpen={open} />
      {current.value==="-" || !extra ? <TextButton label="Refresh" onPress={()=>void result.retry()}/> : null}
    </> : <>
      {(showAll?model.more:model.cards).map((signal,i)=>
        <ListRow key={signal.label} first={i===0} title={signal.label} second={signal.hint}
          trail={signal.value} onPress={()=>setSelected(signal.label)}/>)}
    </>}
  </>;
}
function Rows({rows,onOpen}:{rows:DetailRow[];onOpen:(row:DetailRow)=>void}){
  const steps = useRowsInSteps(rows,15);
  if(!rows.length) return <ListRow title="No items to show"/>;
  return <>
    {steps.rows.map((row,i)=><ListRow key={row.taskId??i} title={row.title}
      second={[row.group,row.detail].filter(Boolean).join(" - ")}
      onPress={row.taskId||row.action?()=>onOpen(row):undefined}/>)}
    <LoadMore more={steps.more} load={steps.showMore}/>
  </>;
}
