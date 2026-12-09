document.addEventListener("DOMContentLoaded", function () {
    const themes = [
        { id: "steel-blue", label: "🔷 Сине-металлическая", className: "" },
        { id: "burgundy", label: "🍷 Бордово-горчичная", className: "theme-burgundy" },
        { id: "teal", label: "🌊 Зелено-синяя", className: "theme-teal" }
    ];

    function applyTheme(themeId) {
        document.body.classList.remove("theme-burgundy", "theme-teal");
        const selected = themes.find(t => t.id === themeId) || themes[0];
        if (selected.className) {
            document.body.classList.add(selected.className);
        }
        localStorage.setItem("whishper-theme", selected.id);

        document.querySelectorAll(".theme-toggle-btn").forEach(btn => {
            btn.classList.toggle("is-active", btn.dataset.theme === selected.id);
        });
    }

    const saved = localStorage.getItem("whishper-theme") || "steel-blue";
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
