// The hidden tab with the project list (features/projects/ProjectListScreen.tsx). New project is still the old form.
import { NewProject } from "../../ExecutionControls";
import { ProjectListScreen } from "../../features/projects/ProjectListScreen";

export default function ProjectListRoute() {
  return <ProjectListScreen page="/project-list" newProject={(form) => <NewProject {...form} />} />;
}
