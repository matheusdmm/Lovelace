const $ = (selector) => document.querySelector(selector);
const phone = matchMedia("(max-width: 767px)");

function button(label, action) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  node.onclick = action;
  return node;
}

function createSheet() {
  const sheet = document.createElement("dialog");
  sheet.className = "mobile-sheet";
  sheet.setAttribute("aria-labelledby", "sheet-title");
  sheet.innerHTML = `<header><h2 id="sheet-title"></h2><button type="button">Close</button></header>
    <input type="search" aria-label="Filter options" placeholder="Search">
    <div class="sheet-options"></div>`;
  document.body.append(sheet);
  const search = sheet.querySelector("input");
  const list = sheet.querySelector(".sheet-options");
  sheet.querySelector("button").onclick = () => sheet.close();
  sheet.onclick = (e) => {
    if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top)
      sheet.close();
  };
  search.oninput = () => {
    const term = search.value.trim().toLowerCase();
    for (const item of list.children)
      item.hidden = !item.textContent.toLowerCase().includes(term);
  };
  phone.addEventListener("change", () => sheet.close());
  return (title, items) => {
    $("#sheet-title").textContent = title;
    search.hidden = items.length < 10;
    search.value = "";
    list.replaceChildren(
      ...items.map(({ label, selected, disabled, run }) => {
        const item = button(label, () => {
          sheet.close();
          run();
        });
        if (selected !== undefined) item.setAttribute("aria-pressed", selected);
        item.disabled = disabled;
        return item;
      }),
    );
    sheet.showModal();
    list.scrollTop = 0;
    list
      .querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "center" });
  };
}

function setupPickers(openSheet) {
  for (const select of document.querySelectorAll(
    ".monitor-select, #setting-language, #setting-appearance, #profile",
  )) {
    const label = select.labels[0].textContent.trim();
    const trigger = button("", () => {
      openSheet(
        label,
        Array.from(select.options, (option) => ({
          label: option.text,
          selected: option.selected,
          disabled: option.disabled,
          run() {
            if (select.matches(":disabled")) return;
            select.value = option.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
          },
        })),
      );
    });
    trigger.className = "mobile-only picker";
    trigger.setAttribute("aria-haspopup", "dialog");
    select.after(trigger);
    function sync() {
      const value = select.selectedOptions[0]?.text ?? "";
      if (trigger.textContent !== value) trigger.textContent = value;
      trigger.setAttribute("aria-label", label + ": " + value);
      trigger.disabled = select.disabled;
    }
    const observer = new MutationObserver(sync);
    observer.observe(select, {
      attributes: true,
      attributeFilter: ["disabled"],
      childList: true,
      subtree: true,
    });
    const fieldset = select.closest("fieldset");
    if (fieldset) observer.observe(fieldset, { attributeFilter: ["disabled"] });
    select.addEventListener("change", sync);
    phone.addEventListener("change", sync);
    sync();
  }
}

export function setupNavigation({
  showView,
  getSession,
  runSessionAction,
  canDelete,
}) {
  const workspace = $(".workspace");
  const header = $(".topbar");
  const brand = $(".brand");
  const log = $("#log-navigation");
  const panel = $("#profile").closest(".model-group");
  const advanced = document.createElement("details");
  advanced.className = "mobile-only advanced";
  advanced.innerHTML = "<summary>On-device processing</summary>";
  $(".recorder").append(advanced);
  function updateSetup() {
    advanced.open = !panel.hasAttribute("data-ready");
  }
  new MutationObserver(updateSetup).observe(panel, {
    attributeFilter: ["data-ready"],
  });
  updateSetup();
  for (const item of document.querySelectorAll(".navigation .nav-item"))
    item.title = item.textContent.trim();
  const openSheet = createSheet();
  setupPickers(openSheet);

  const back = button("‹ Sessions", () => history.back());
  back.className = "mobile-back";
  header.prepend(back);
  const more = button("•••", () => {
    const session = getSession();
    if (!session) return;
    const action = (label, name, disabled) => ({
      label,
      disabled,
      run: () => runSessionAction(name, session),
    });
    const actions = [
      action(
        session.favorite ? "Remove from favorites" : "Add to favorites",
        "favorite",
      ),
      action("Download transcript", "transcript", !session.has_transcript),
      action("Download summary", "summary", !session.has_summary),
    ];
    for (const control of [$("#retry"), $("#restart")]) {
      if (!control.hidden)
        actions.push({
          label: control.textContent.trim(),
          disabled: control.disabled,
          run: () => control.click(),
        });
    }
    actions.push(action("Delete session…", "delete", !canDelete()));
    openSheet("Session actions", actions);
  });
  more.className = "mobile-more";
  more.setAttribute("aria-label", "Session actions");
  more.setAttribute("aria-haspopup", "dialog");
  header.append(more);

  const search = document.createElement("input");
  search.type = "search";
  search.className = "mobile-only session-search";
  search.placeholder = "Search sessions";
  search.setAttribute("aria-label", "Search sessions by date, time or status");
  $("#history").before(search);
  const noResults = document.createElement("p");
  noResults.className = "list-empty";
  noResults.textContent = "No matching sessions";
  search.after(noResults);
  function filter() {
    const term = phone.matches ? search.value.trim().toLowerCase() : "";
    const rows = document.querySelectorAll("#history .session-row");
    let matches = 0;
    for (const row of rows) {
      row.hidden = !row
        .querySelector(".session")
        .textContent.toLowerCase()
        .includes(term);
      if (!row.hidden) matches++;
    }
    noResults.hidden = !term || matches > 0;
  }
  search.oninput = filter;
  new MutationObserver(filter).observe($("#history"), { childList: true });

  // The shared UI selects the first session even while the list is visible.
  // Only explicit row clicks or history navigation should open a mobile review.
  let restoring = false;
  let suspendedDetail;
  function navigate(view, id) {
    suspendedDetail = undefined;
    if (!phone.matches) return;
    const detail = workspace.dataset.detail;
    if (id)
      back.textContent =
        (restoring ? history.state.origin : workspace.dataset.view) === "record"
          ? "‹ Recorder"
          : "‹ Sessions";
    if (detail && detail !== id) $("#audio").pause();
    if (id) workspace.dataset.detail = id;
    else delete workspace.dataset.detail;
    if (!restoring && (view !== workspace.dataset.view || detail !== id)) {
      history.pushState({ view, id, origin: workspace.dataset.view }, "");
    }
    if (id)
      queueMicrotask(() => $("#session-title").focus({ preventScroll: true }));
    else if (detail && view === "sessions")
      queueMicrotask(() =>
        $("#history .session[aria-current]")?.focus({ preventScroll: true }),
      );
  }
  window.lovelaceWeb.navigate = navigate;
  window.lovelaceWeb.sessionDeleted = (id) => {
    if (workspace.dataset.detail === id) history.back();
  };
  window.addEventListener("popstate", ({ state }) => {
    if (!phone.matches || !state?.view) return;
    restoring = true;
    try {
      const row =
        state.id &&
        Array.from(document.querySelectorAll("#history .session")).find(
          (item) => item.dataset.id === state.id,
        );
      if (row) row.click();
      else showView(state.view);
    } finally {
      restoring = false;
    }
  });
  function layout() {
    filter();
    if (phone.matches) {
      header.prepend(brand);
      $(".recorder").append(log);
      advanced.append(panel);
      if (suspendedDetail && suspendedDetail === getSession()?.id) {
        workspace.dataset.detail = suspendedDetail;
      } else {
        history.replaceState({ view: workspace.dataset.view }, "");
      }
    } else {
      $(".sidebar").prepend(brand);
      $('.navigation [data-view-target="settings"]').before(log);
      $("#model-setup-hint").after(panel);
      suspendedDetail = workspace.dataset.detail;
      delete workspace.dataset.detail;
    }
  }
  phone.addEventListener("change", layout);
  layout();
}
