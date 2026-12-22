import { useEffect } from "react";

/** Keeps the browser tab's title on `title` while the component is shown. */
function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export { useDocumentTitle };
