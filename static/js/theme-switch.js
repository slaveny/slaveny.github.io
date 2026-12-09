document.addEventListener("DOMContentLoaded", function () {
    const themes = [
        { id: "titanium", label: "⚙️ Титан и рубин", className: "" },
        { id: "steel-blue", label: "🔷 Синий металлик", className: "theme-steel" },
        { id: "teal", label: "🌊 Изумрудный металлик", className: "theme-teal" }
    ];

    function applyTheme(themeId) {
        document.body.classList.remove("theme-steel", "theme-teal");
        const selected = themes.find(t => t.id === themeId) || themes[0];
        if (selected.className) {
            document.body.classList.add(selected.className);
        }
        localStorage.setItem("whishper-theme-v2", selected.id);

        document.querySelectorAll(".theme-toggle-btn").forEach(btn => {
            btn.classList.toggle("is-active", btn.dataset.theme === selected.id);
        });
    }

    const saved = localStorage.getItem("whishper-theme-v2") || "titanium";
    applyTheme(saved);

    const footerCopyright = document.querySelector(".footer__copyright");
    if (!footerCopyright) return;

    const wrap = document.createElement("div");
    wrap.className = "theme-switcher-wrap";

    themes.forEach(theme => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "theme-toggle-btn";
        btn.dataset.theme = theme.id;
        btn.textContent = theme.label;
        if (theme.id === saved) {
            btn.classList.add("is-active");
        }
        btn.addEventListener("click", function () {
            applyTheme(theme.id);
        });
        wrap.appendChild(btn);
    });

    footerCopyright.appendChild(wrap);
});
