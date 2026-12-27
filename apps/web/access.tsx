import { useState } from "react";
export function Login() {
  const [error, setError] = useState("");
  return (
    <main className="login">
      <h1>MultiWork</h1>
      <p>登录私有工作台</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const key = new FormData(e.currentTarget).get("key");
          try {
            const res = await fetch("/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ key }),
            });
            if (res.ok) return location.reload();
            setError(
              res.status === 429
                ? "请求过多，请稍后再试"
                : "请检查工作台访问密钥",
            );
          } catch {
            setError("连接失败");
          }
        }}
      >
        <label>
          访问密钥
          <input
            name="key"
            type="password"
            required
            autoComplete="current-password"
          />
        </label>
        <button>登录</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}
