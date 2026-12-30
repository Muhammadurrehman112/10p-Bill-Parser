import type { CaseView } from "../lib/store";
import { NO_NEWS, useKept } from "./useKept";

/** What has arrived for a case since its questions were last open. */
export function Unread({ item }: { item: CaseView }) {
  const [news] = useKept(`${item.id}/news`, NO_NEWS);
  const answers = item.qa.filter((q) => q.unread).length;
  const replies = news.filter((n) => n !== "error").length;
  return (
    <>
      {answers > 0 && <span className="badge unread">{answers === 1 ? "New answer" : `${answers} new answers`}</span>}
      {replies > 0 && <span className="badge unread">{replies === 1 ? "New reply" : `${replies} new replies`}</span>}
      {news.includes("error") && <span className="badge bad">Couldn’t finish</span>}
    </>
  );
}
