import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

function PickProject() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Pick a project</EmptyTitle>
        <EmptyDescription>
          Git reads one project's workspace. Choose a project from the menu at the top of the
          navigation; “All projects” spans several and has no repositories of its own.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export { PickProject };
