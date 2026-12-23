/** The data a board page carries, or nothing when the text is no board page. */
export const pageData = (html) => /<script type="application\/json" id="board-(?:data|source)">.*?<\/script>/s.exec(html)?.[0];
