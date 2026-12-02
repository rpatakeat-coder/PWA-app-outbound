/* QUE FOLHA ABRE DEPOIS DO "CHEGUEI" (02/12/26).

   O Julyan: "precisamos que a ficha tenha preenchimento, que eu veja o que estão fazendo". Medido de 23/11 a
   02/12: de 196 visitas com prova, 36 ficaram sem registro nenhum. Uma parte era ficha que o executivo fechou
   (já coberta pela pendência que abre antes do próximo Cheguei); a outra era visita que NUNCA recebeu folha:

     · ex-cliente (status churn): a "Visita de reativação" não abria nada, embora a FichaDeRua já saiba tratar
       o ex-cliente (cria o negócio de reativação em Prospecção);
     · cliente ganho pelo Field (status ganho_fs): só o status `cliente` abria a folha de relacionamento.

   Aqui fica a regra num lugar só, para os quatro pontos do App que perguntam a mesma coisa. */

/** lead e ex-cliente: a ficha de rua (como foi, quem decide, próximo passo) */
export function pedeFichaDeRua(status: string | null | undefined): boolean {
  return status === 'lead' || status === 'churn';
}

/** cliente ativo, da base ou ganho pelo Field: a folha de relacionamento (pediu indicação?) */
export function pedeRelacionamento(status: string | null | undefined): boolean {
  return status === 'cliente' || status === 'ganho_fs';
}
