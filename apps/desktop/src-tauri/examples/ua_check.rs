//! Проверка Cloudflare: gitlab.com /user с нашим User-Agent (токен — TEST_TOKEN в env).
fn main() {
    let agent = pixo_workspace_lib::hosting::api_agent();
    let token = std::env::var("TEST_TOKEN").expect("TEST_TOKEN");
    let mut resp = agent
        .get("https://gitlab.com/api/v4/user")
        .header("Authorization", &format!("Bearer {token}"))
        .call()
        .expect("transport");
    let status = resp.status().as_u16();
    let body = resp.body_mut().read_to_string().unwrap_or_default();
    let head: String = body.chars().take(80).collect();
    println!("status={status} body_head={head}");
}
