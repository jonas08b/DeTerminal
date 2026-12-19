document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const password = document.getElementById("password").value;
  const errorEl = document.getElementById("login-error");
  errorEl.hidden = true;

  try {
    const resp = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });

    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      errorEl.textContent = data.error || "Inloggen mislukt.";
      errorEl.hidden = false;
      return;
    }

    window.location.href = "/dashboard.html";
  } catch (err) {
    errorEl.textContent = "Netwerkfout, probeer opnieuw.";
    errorEl.hidden = false;
  }
});
