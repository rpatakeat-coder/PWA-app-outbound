// Como o vendedor pergunta, por página do Playbook. A busca é por palavra: sem estas pistas,
// "o dono nunca está" não acha o capítulo do decisor, que fala em "barreira" e "quem assina".
//
// SÓ ENTRA NO MATERIAL DA HUBIA A PÁGINA QUE ESTÁ NESTA LISTA (02/12/2026, Julyan: "ela pega
// direto do sistema e explica certinho; se pegar do nosso playbook fica zoado"). Ficam as
// páginas do OFÍCIO do vendedor (rua, decisor, objeção, follow-up, funil, rotina, carreira).
// Ficam de fora, de propósito, as de PRODUTO (catálogo, ecossistema, equipamentos, FAQ técnica,
// dark kitchen, rota, OFX, multilojas, displays, concorrência, mapa dor-solução, links): isso a
// Hubia sabe melhor pelas fontes dela, que vêm do sistema.
export const PISTAS: Record<string, string> = {
  'excelencia': 'excelência padrão melhor vendedor mentalidade postura pitch língua do dono domínio técnico mandamentos',
  'onboarding': 'novato primeiros dias rampa rampagem 60 dias padrinho semana 1 imersão gate corte treinamento começar',
  'metas-cadencia': 'meta quantas visitas por dia quantos clientes por mês funil números cadência SLA MRR ticket conta matemática nunca prometer',
  'rotina-executivo': 'rotina dia semana horário cronograma planejar planejamento agenda funil inverso daily que horas sair calendário',
  'prospeccao-inteligente': 'prospectar prospecção achar restaurante lead novo Casa dos Dados Econodata Google Maps Instagram CNPJ pesquisar antes de sair',
  'prospeccao-porta-a-porta': 'porta a porta rua abordagem abordar chegar no restaurante microrrota bairro scanner salão primeira fala registrar visita',
  'acesso-decisor': 'dono nunca está não está ele não está gerente funcionário barra barreira porteiro decisor quem decide quem assina falar com o dono chegar no dono sócio',
  'achar-decisor': 'decisor nome do dono descobrir quem é o dono sócio quadro societário horário que o dono está voltar retorno staff garçom caixa',
  'gatilhos-do-mapa': 'mapa fala pronta o que falar na porta motivo da visita casa nova recém-aberto casa cheia prazo estourou cobrar',
  'follow-up': 'follow-up followup retorno voltar sumiu não responde parou de responder esfriou próximo passo depois da demo insistir cobrar cliente SLA',
  'rua-whatsapp': 'WhatsApp mensagem ligação ligar confirmar visita marcar horário texto áudio',
  'objecoes': 'objeção caro achou caro preço alto sem dinheiro vou pensar falar com sócio não é o momento agora não contorno contornar',
  'objecao-ja-tenho-sistema': 'já tenho sistema já usa outro sistema satisfeito concorrente Saipos Consumer Goomer Anota Aí trocar de sistema migrar medo de trocar',
  'fechamento': 'fechar fechamento pagamento pagar setup taxa assinar contrato Asaas boleto pix cartão hoje fechar na mesa',
  'clientes-mrr': 'carteira território bairro mancha MRR ticket alto ICP cliente ideal perfil volume valor trimestral anual',
  'pipeline': 'etapa etapas funil pipeline mover negócio mudar de etapa avançar card Prospecção Visita Conversa com Decisor Demo Proposta Negociação Ag. Pagamento Ganho Enviado Onboarding Perdido Reciclagem Conta Alvo critério',
  'dados-cadastro': 'cadastro dados do cliente implantação prazo quanto tempo para implantar onboarding o que precisa mandar cardápio CNPJ certificado fiscal documentos depois de fechar',
  'relacionamento': 'pós-venda indicação pedir indicação visita de cortesia cliente ativo relacionamento base',
  'evitar-churn': 'churn cancelar cancelamento cliente quer sair insatisfeito reclamação reter retenção resgate CS',
  'plano-carreira': 'carreira promoção crescer líder team leader degraus avaliação o que a empresa mede',
  'rotina-gestor': 'gestor líder 1:1 um a um ritual auditoria do funil cobrança do time',
};

// As páginas de PRODUTO do Playbook. Não vão junto da pergunta: só entram como segunda fonte,
// quando a Hubia diz que não sabe ("se ela não souber, pode usar o playbook, mas ela é a fonte
// sempre principal", Julyan, 02/12/2026). A resposta sai marcada como vinda do Playbook comercial.
export const PISTAS_PRODUTO: Record<string, string> = {
  'ecossistema-takeat': 'ecossistema pilares o que a Takeat faz produto módulos comparativo concorrência diferencial por que a Takeat',
  'catalogo-solucoes': 'funcionalidade módulo em que plano entra qual plano tem KDS garçom digital cardápio QR code totem delivery cashback fidelidade reservas estoque ficha técnica fiscal nota CFO IA Teka CRM adicional',
  'concorrencia': 'concorrente concorrência battlecard comparar marketplace iFood sistema barato',
  'dark-kitchen': 'dark kitchen marca virtual várias marcas mesma cozinha CNPJ delivery só delivery',
  'rota-inteligente': 'rota inteligente entregador motoboy despacho delivery próprio agrupar pedidos',
  'conciliacao-ofx': 'conciliação bancária OFX extrato banco financeiro fechar o mês caixa',
  'multilojas': 'multiloja multilojas franquia rede várias lojas unidades filiais franqueadora Enterprise CNPJs',
  'equipamentos': 'equipamento computador impressora tablet totem SiTef TEF balança maquininha requisito mínimo Windows internet',
  'displays-comandas': 'display comanda material de mesa QR code na mesa placa acrílico solicitar pedir material',
  'faq': 'pode dar desconto cortesia fidelidade multa cancelar internet cair offline maquininha adquirente Stone Cielo Rede balança integração iFood 99Food política comercial',
  'mapa-dor-solucao': 'dor problema do dono fila falta de garçom gestão margem fidelização divisão de conta estoque qual módulo resolve',
  'links-uteis': 'link links atalho onde fica site demonstração ambiente demo formulário grupo',
};
