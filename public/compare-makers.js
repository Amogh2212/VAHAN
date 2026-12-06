(() => {
  const integer = new Intl.NumberFormat("en-IN");
  const percent = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat("en-IN", { signDisplay: "exceptZero" });
  window.CompareMakers = {
    bind(panel) {
      const form = panel.querySelector("#compareMakerSearch");
      const search = panel.querySelector("#compareMakerTerm");
      const searchButton = form.querySelector("button");
      const choices = panel.querySelector("#compareMakerChoices");
      const select = panel.querySelector("#compareMakerSelect");
      const add = panel.querySelector("#compareMakerAdd");
      const status = panel.querySelector("#compareMakerStatus");
      const table = panel.querySelector("#compareMakersTable");
      const tbody = panel.querySelector("#compareMakersRows");
      const basis = panel.querySelector("#compareMakersBasis");
      const badge = panel.querySelector("#compareMakersSample");
      let scopes = null, catalogRequest = null, sample = false;
      const entries = new Map();
      function reset() {
        catalogRequest?.abort();
        catalogRequest = null;
        entries.forEach(entry => entry.controller?.abort());
        entries.clear();
        scopes = null;
        sample = false;
        panel.hidden = choices.hidden = table.hidden = basis.hidden = badge.hidden = true;
        search.value = status.textContent = "";
        searchButton.disabled = false;
        select.replaceChildren();
        tbody.replaceChildren();
      }
      function setSides(nextScopes, fixture) {
        if (JSON.stringify(nextScopes) === JSON.stringify(scopes) && fixture === sample) return;
        reset();
        if (nextScopes) {
          scopes = nextScopes;
          sample = fixture;
          panel.hidden = false;
          badge.hidden = !sample;
        }
      }
      async function json(url, options) {
        const response = await fetch(url, options);
        const payload = await response.json();
        if (!response.ok) throw new Error(response.status === 400 && payload.error
          ? payload.error : "VAHAN maker data is unavailable. Try again.");
        return payload;
      }
      search.addEventListener("input", () => {
        catalogRequest?.abort();
        catalogRequest = null;
        searchButton.disabled = false;
        choices.hidden = true;
        status.textContent = "";
        select.replaceChildren();
      });
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!scopes || search.value.trim().length < 2 || searchButton.disabled) return;
        const controller = new AbortController();
        catalogRequest = controller;
        choices.hidden = true;
        searchButton.disabled = true;
        status.textContent = "Searching the VAHAN catalog…";
        try {
          const data = await json("/api/compare/maker-search?" + new URLSearchParams({ q: search.value.trim() }), { signal: controller.signal });
          if (catalogRequest !== controller) return;
          const results = Array.isArray(data.makers) ? data.makers.filter(item => typeof item === "string" && item.length <= 160) : [];
          select.replaceChildren(...results.map(name => new Option(name, name)));
          choices.hidden = !results.length;
          add.disabled = !results.length;
          status.textContent = results.length ? "Choose a matching maker." : "No matching makers. Try a shorter name.";
          if (results.length) select.focus();
        } catch (error) {
          if (catalogRequest === controller) status.textContent = error.message;
        } finally {
          if (catalogRequest === controller) {
            catalogRequest = null;
            searchButton.disabled = false;
          }
        }
      });
      function cell(row, content, header = false) {
        const td = document.createElement(header ? "th" : "td");
        if (header) td.scope = "row";
        td.textContent = content;
        row.append(td);
        return td;
      }
      function action(parent, text, handler, maker) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.setAttribute("aria-label", text + " " + maker);
        button.addEventListener("click", handler);
        parent.append(button);
      }
      const show = side => !side ? "Loading…" : side.status !== "ready" ? "Unavailable"
        : integer.format(side.count) + (typeof side.share === "number" ? " · " + percent.format(side.share) + "%" : "");
      function renderRow(maker, entry) {
        const row = entry.row;
        row.replaceChildren();
        cell(row, maker, true);
        const [a,b] = entry.sides;
        cell(row, show(a));
        cell(row, show(b));
        const comparable = a?.status === "ready" && b?.status === "ready";
        let delta = comparable ? signed.format(b.count-a.count) : "—";
        if (comparable && [a.share,b.share].every(value => typeof value === "number")) {
          const diff = Math.round((b.share - a.share) * 100) / 100;
          delta += " · " + (diff > 0 ? "+" : "") + percent.format(diff) + " pp";
        }
        cell(row, delta);
        const actions = cell(row, "");
        if (a?.status === "unavailable" || b?.status === "unavailable") action(actions, "Retry", () => load(maker, entry), maker);
        action(actions, "Remove", () => {
          entry.controller?.abort();
          entries.delete(maker);
          row.remove();
          table.hidden = basis.hidden = !entries.size;
          status.textContent = "Removed " + maker + ".";
          search.focus();
        }, maker);
      }
      async function load(maker, entry) {
        entry.controller?.abort();
        const controller = new AbortController();
        entry.controller = controller;
        entry.sides = entry.sides.map(side => side?.status === "ready" ? side : null);
        renderRow(maker, entry);
        status.textContent = "Fetching registrations for " + maker + "…";
        try {
          const data = await json("/api/compare/makers", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ maker, sides: scopes }), signal: controller.signal });
          if (entries.get(maker) !== entry || entry.controller !== controller) return;
          if (!Array.isArray(data.sides) || data.sides.length !== 2 || data.maker !== maker) throw new Error("Maker data was not returned.");
          entry.sides = entry.sides.map((previous,i) => {
            const side = data.sides[i];
            if (side?.status !== "ready" || !Number.isSafeInteger(side.count) || side.count < 0) return previous ?? { status: "unavailable" };
            return { status: "ready", count: side.count, share: Number.isFinite(side.share) && side.share >= 0 && side.share <= 100 ? side.share : null };
          });
          status.textContent = entry.sides.every(side => side.status === "ready") ? "Updated " + maker + "." : "Some counts are unavailable. Retry the lookup.";
        } catch (error) {
          if (entries.get(maker) !== entry || entry.controller !== controller) return;
          entry.sides = entry.sides.map(side => side ?? { status: "unavailable" });
          status.textContent = error.message;
        }
        renderRow(maker, entry);
      }
      add.addEventListener("click", () => {
        const maker = select.value;
        if (!scopes || !maker) return;
        if (entries.has(maker)) { status.textContent = maker + " is already shown."; return; }
        if (entries.size >= 5) { status.textContent = "You can display five makers at a time. Remove one to add another."; return; }
        const entry = { row: document.createElement("tr"), sides: [null,null] };
        entries.set(maker, entry);
        tbody.append(entry.row);
        table.hidden = basis.hidden = false;
        load(maker, entry);
      });
      return { reset, setSides };
    },
  };
})();
