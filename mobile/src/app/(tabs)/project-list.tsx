import { NativeProjects } from "../../ExecutionControls";
import { Page } from "../../Workspace";

export default function Projects() {
  return (
    <Page showsVerticalScrollIndicator={false}>
      <NativeProjects />
    </Page>
  );
}
