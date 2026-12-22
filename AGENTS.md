# Instruções do projeto — EstudAI

## Git

- **Nunca faça `git push`.** O limite é commit local.
- Faça push somente se o usuário pedir explicitamente na conversa atual.
- Não reverta, reescreva ou cancele pushes já realizados sem autorização explícita.

## Regras já definidas

- EstudAI é a plataforma. Os módulos são ExplicAI (chat), TreinAI (questões) e OrganizAI (tarefas).
- ExplicAI (`/ia/`) é a entrada principal. `/` vai para `login.html`, que segue para o ExplicAI (direto, com o login desligado).
- As chaves `organizaai.*` do `localStorage` mantêm os nomes antigos: mudar apagaria os dados de quem já usa.
- `vercel.json` é a fonte da verdade para redirects, rewrites e headers. Use `npm run dev` localmente — não use `npx serve .`.
- Login com Google ligado e opcional (`ORGANIZAAI_AUTH_ENABLED = true`): quem escolhe "sem conta" usa o modo visitante. Nunca expor secrets ou tokens no frontend/repositório.
- Matemática nas respostas da IA sem LaTeX: usar `√`, `²`, `³`, `·`, `÷`, `≈`, frações como `a/b`.
- Documentação canônica: `README.md` e `docs/DOCUMENTACAO.md`.
