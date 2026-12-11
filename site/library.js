function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function countBy(questions, keyFor) {
  const counts = new Map();
  for (const question of questions) {
    const key = keyFor(question);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function buildTopicMatrix({ subjects, questions, years, linkTo }) {
  const counts = countBy(questions, ({ topic, year }) => `${topic}/${year}`);
  const table = element("table", "topic-matrix-table");
  table.append(element("caption", "visually-hidden", "各考点历年真题数量"));

  const columns = table.createTHead().insertRow();
  const topicColumn = element("th", "matrix-topic", "考点");
  topicColumn.scope = "col";
  columns.append(topicColumn);
  for (const year of years) {
    const yearColumn = element("th", "matrix-year", year);
    yearColumn.id = `matrix-year-${year}`;
    yearColumn.scope = "col";
    columns.append(yearColumn);
  }

  for (const subject of subjects) {
    const group = table.createTBody();
    const subjectRow = group.insertRow();
    subjectRow.className = "matrix-subject";
    const subjectHeading = element("th", "", subject.label);
    subjectHeading.id = `matrix-subject-${subject.id}`;
    subjectHeading.scope = "rowgroup";
    subjectHeading.colSpan = years.length + 1;
    subjectRow.append(subjectHeading);

    for (const topic of subject.topics) {
      const row = group.insertRow();
      const heading = element("th", "matrix-topic", topic.label);
      heading.id = `matrix-topic-${topic.id}`;
      heading.scope = "row";
      row.append(heading);

      for (const year of years) {
        const cell = row.insertCell();
        cell.className = "matrix-cell";
        cell.headers = `${subjectHeading.id} ${heading.id} matrix-year-${year}`;
        const count = counts.get(`${topic.id}/${year}`) ?? 0;
        if (count) {
          const link = linkTo({ mode: "browse", scope: topic.id, year });
          const label = `${year} 年，${topic.label}，${count} 道真题`;
          link.classList.add("matrix-count");
          link.dataset.density = Math.min(count, 4);
          link.textContent = count;
          link.setAttribute("aria-label", label);
          link.title = label;
          cell.append(link);
        } else {
          const empty = element("span", "matrix-empty", "—");
          empty.setAttribute("aria-hidden", "true");
          cell.append(empty, element("span", "visually-hidden", "0 题"));
        }
      }
    }
  }
  return table;
}

export function buildPaperArchive({ questions, years, linkTo }) {
  const counts = countBy(questions, ({ year }) => year);
  const archive = document.createDocumentFragment();
  for (const year of years) {
    const count = counts.get(year) ?? 0;
    const item = element("li");
    const link = linkTo({ mode: "browse", year });
    link.classList.add("paper-year-link");
    link.setAttribute("aria-label", `${year} 年，${count} 道真题`);
    link.append(
      element("span", "paper-year-number", `${year} 年`),
      element("span", "paper-year-count", `${count} 题`),
    );
    const original = linkTo({ mode: "paper", year });
    original.classList.add("paper-original-link");
    original.textContent = "原卷";
    original.setAttribute("aria-label", `${year} 年原卷排版`);
    original.title = `查看 ${year} 年原卷 LaTeX 排版`;
    item.append(link, original);
    archive.append(item);
  }
  return archive;
}
