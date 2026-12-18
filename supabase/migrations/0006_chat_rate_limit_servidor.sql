-- Só a função chat, com a chave de serviço, registra pedidos no limite por hora.
-- Antes, qualquer visitante podia chamar o contador direto e mexer no limite de outra pessoa.
grant execute on function public.registrar_chat_request(text, integer, integer) to service_role;
revoke execute on function public.registrar_chat_request(text, integer, integer) from public, anon, authenticated;
