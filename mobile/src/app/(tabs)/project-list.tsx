import { NativeProjects } from "../../ExecutionControls";
import { Page } from "../../Workspace";

export default function Projects() {
  return (
    <Page showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
      <NativeProjects />
    </Page>
  );
}
