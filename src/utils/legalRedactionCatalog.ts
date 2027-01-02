export type LegalRedactionCategory =
  | 'DISCENTE_IDENTITY'
  | 'DISCENTE_INDIRECT_ID'
  | 'PRIVATE_CONTACT'
  | 'BULK_CONTACT_LIST'
  | 'SENSITIVE_DOCUMENT_ID'
  | 'SENSITIVE_PERSONAL_DATA'
  | 'MINOR_PROTECTION';

export interface LegalRedactionSpec {
  category: LegalRedactionCategory;
  /** Etiqueta padronizada de comprimento fixo por categoria (evita length leakage) */
  cellTag: string;
  shortLabel: string;
  legalBasis: string;
  explanation: string;
  appliesTo: string;
}

export const LEGAL_REDACTION_CATALOG: Record<LegalRedactionCategory, LegalRedactionSpec> = {
  DISCENTE_IDENTITY: {
    category: 'DISCENTE_IDENTITY',
    cellTag: '[OCULTADO: LGPD Art. 5º II e Art. 11 II "c" — Identidade Discente]',
    shortLabel: 'Identidade Discente (LGPD Sensível)',
    legalBasis: 'LGPD Art. 5º II, Art. 11 §1º e II "c"; LAI Art. 31 §1º I',
    explanation:
      'O nome completo de alunos, cursistas e bolsistas vinculados a programas de Ações Afirmativas, cotas ou formação antirracista (como UNIAFRO/PAA) pode revelar origem étnico-racial ou condição socioeconômica por inferência, exigindo anonimização em cópias públicas de pesquisa.',
    appliesTo: 'Nomes completos e menções nominais de discentes, cursistas e bolsistas (Abas 1, 2, 3 e texto livre)',
  },
  DISCENTE_INDIRECT_ID: {
    category: 'DISCENTE_INDIRECT_ID',
    cellTag: '[OCULTADO: LGPD Art. 7º IV e Art. 12 — Identificador Indireto]',
    shortLabel: 'Identificador Indireto Discente',
    legalBasis: 'LGPD Art. 7º IV e Art. 12; LAI Art. 7º §2º',
    explanation:
      'URLs pessoais de Currículo Lattes, ORCID, Escavador ou redes acadêmicas permitem reidentificação imediata do discente mesmo quando o nome foi removido.',
    appliesTo: 'Link_Lattes_CNPq, Perfil_Academico_Alternativo, ORCID e hyperlinks pessoais de discentes',
  },
  PRIVATE_CONTACT: {
    category: 'PRIVATE_CONTACT',
    cellTag: '[OCULTADO: LGPD Art. 6º III e LAI Art. 31 §1º I — Contato Privado]',
    shortLabel: 'Contato Privado (E-mail / Telefone)',
    legalBasis: 'LGPD Art. 6º III (Minimização); LAI Art. 31 §1º I',
    explanation:
      'Endereços de e-mail pessoais, prefixos citados em notas e telefones particulares integram a vida privada do titular e não são necessários à finalidade histórica ou estatística da cópia derivada.',
    appliesTo: 'Colunas de e-mail e telefone em todas as abas (inclusive docentes) e menções em observações',
  },
  BULK_CONTACT_LIST: {
    category: 'BULK_CONTACT_LIST',
    cellTag: '[LISTA OCULTADA: LGPD Art. 6º III e Art. 46 — Contatos em Massa]',
    shortLabel: 'Lista de Disparo em Massa (Cco)',
    legalBasis: 'LGPD Art. 6º III e Art. 46 (Segurança da Informação)',
    explanation:
      'Blocos operacionais de endereços preparados para cópia oculta (Cco) concentram dezenas de contatos pessoais e são substituídos integralmente por um marcador único de segurança.',
    appliesTo: 'Abas de listas rápidas de e-mail / Cco (ex.: 6_Listas_Copia_Rapida_Cco)',
  },
  SENSITIVE_DOCUMENT_ID: {
    category: 'SENSITIVE_DOCUMENT_ID',
    cellTag: '[OCULTADO: LAI Art. 31 §1º I e LGPD Art. 6º III — Dado Cadastral]',
    shortLabel: 'Dado Cadastral / Documental / Clínico',
    legalBasis: 'LAI Art. 31 §1º I; LGPD Art. 5º I–II e Art. 6º III; Res. CNS 510/2016',
    explanation:
      'Documentos civis (CPF, RG, NIS), endereços residenciais, datas de nascimento, matrículas, dados bancários, notas individuais e registros clínicos são ocultados para proteger intimidade e prevenir fraudes.',
    appliesTo: 'CPF, RG, CEP/Endereço, Matrícula/RA, Nascimento, Bancários, Notas e Saúde',
  },
  SENSITIVE_PERSONAL_DATA: {
    category: 'SENSITIVE_PERSONAL_DATA',
    cellTag: '[OCULTADO: LGPD Art. 5º II e Art. 11 — Dado Pessoal Sensível]',
    shortLabel: 'Dado Pessoal Sensível (LGPD Art. 5º II)',
    legalBasis: 'LGPD Art. 5º II e Art. 11; LAI Art. 31 §1º I',
    explanation:
      'Informações sobre origem racial ou étnica (autodeclaração de cor/raça), convicção religiosa, filiação sindical/política ou dados de saúde constituem dados pessoais sensíveis sob proteção reforçada da LGPD.',
    appliesTo: 'Autodeclaração de Cor/Raça, Etnia, Religião, Filiação Sindical/Partidária e Saúde/CID',
  },
  MINOR_PROTECTION: {
    category: 'MINOR_PROTECTION',
    cellTag: '[OCULTADO: LGPD Art. 14 e ECA Art. 17 — Proteção de Menor]',
    shortLabel: 'Proteção de Criança ou Adolescente',
    legalBasis: 'LGPD Art. 14; ECA (Lei nº 8.069/1990) Art. 17',
    explanation:
      'Dados de crianças e adolescentes exigem proteção reforçada e absoluta inviolabilidade da identidade em qualquer difusão documental.',
    appliesTo: 'Registros identificados como referentes a menores de 18 anos',
  },
};

export interface LegalEducationPillar {
  title: string;
  articles: string;
  detail: string;
}

export const UI_LEGAL_NOTICES = {
  whyHideDiscenteNamesTitle: 'Por que a lei exige ocultar nomes de discentes?',
  whyHideDiscenteNamesLead:
    'Um nome completo parece apenas um dado cadastral comum, mas no contexto do Programa Memória Viva (UEMG / FAE-UFMG) três regras jurídicas combinadas tornam obrigatória sua ocultação em cópias de acesso público:',
  whyHideDiscenteNamesPoints: [
    {
      title: '1. Dado pessoal sensível por contexto ou inferência',
      articles: 'LGPD Art. 5º, II e Art. 11, § 1º',
      detail:
        'A LGPD protege como dado sensível qualquer informação sobre origem racial ou étnica e estende a mesma proteção rígida a tratamentos que revelem esse atributo. Associar um nome a turmas de Ações Afirmativas, cotas ou UNIAFRO pode expor publicamente a identidade étnico-racial ou trajetória socioeconômica sem consentimento atual.',
    },
    {
      title: '2. Dever de anonimização em pesquisa acadêmica',
      articles: 'LGPD Art. 6º I e III, Art. 7º IV e Art. 11 II "c"',
      detail:
        'Para estudos conduzidos por universidades públicas e órgãos de pesquisa, a lei dispensa consentimento individual desde que garantida, sempre que possível, a anonimização dos dados pessoais e a limitação ao mínimo necessário.',
    },
    {
      title: '3. Diferença entre papel institucional (docentes) e discentes',
      articles: 'LAI Art. 31, § 1º, I e Art. 7º, § 2º',
      detail:
        'Docentes e coordenadores exercem função pública ou autoria intelectual registrada (memória institucional), mantendo nome e Lattes preservados (ocultando-se apenas contatos privados). Já alunos, cursistas e bolsistas são particulares protegidos por sigilo de vida privada de até 100 anos — cabendo acesso público à parte não sigilosa mediante tarjamento.',
    },
  ] as LegalEducationPillar[],
  warningIfUserUnchecksStudentRedaction:
    'Atenção jurídica (LGPD Art. 5º II, Art. 11 II "c" e LAI Art. 31 §1º I): com os nomes e links de discentes visíveis, este arquivo NÃO pode ser divulgado como cópia pública anonimizada. O perfil foi alterado automaticamente para Uso Interno Controlado (_tarjado_interno) — restrito à equipe autorizada.',
  coverBannerPublic:
    'CÓPIA DERIVADA ANONIMIZADA PARA ACESSO PÚBLICO — Programa Memória Viva (UEMG / FAE-UFMG). Contatos privados, nomes e links pessoais de discentes ocultados conforme LGPD (Lei nº 13.709/2018, Arts. 5º II, 6º III, 7º IV, 11 II "c" e 12) e LAI (Lei nº 12.527/2011, Art. 7º §2º e Art. 31 §1º I). Nomes e perfis públicos de docentes/coordenação preservados pela função institucional.',
  coverBannerInternal:
    'CÓPIA DERIVADA DE USO INTERNO CONTROLADO — Programa Memória Viva (UEMG / FAE-UFMG). Contatos privados (e-mails, telefones e listas Cco) ocultados conforme LGPD Art. 6º III e Art. 46. Nomes preservados exclusivamente sob sigilo interno à equipe autorizada — NÃO PUBLICAR EM ACESSO ABERTO.',
  coverLgpdNotePublic:
    'Cópia derivada anonimizada para acesso público (Programa Memória Viva — UEMG / FAE-UFMG). Contatos privados (e-mails, telefones particulares e listas Cco), nomes completos, menções nominais e links pessoais de discentes foram ocultados conforme LGPD (Lei nº 13.709/2018, Arts. 5º II, 6º III, 7º IV, 11 II "c" e 12) e LAI (Lei nº 12.527/2011, Art. 7º §2º e Art. 31 §1º I). Apenas nomes e vínculos institucionais públicos de docentes e coordenação (aba de docentes/coordenação) foram preservados.',
  coverLgpdNoteInternal:
    'Cópia derivada de uso interno controlado (Programa Memória Viva — UEMG / FAE-UFMG). Contatos privados (e-mails, telefones particulares e listas Cco) foram ocultados conforme LGPD Art. 6º III e Art. 46. Nomes permanecem visíveis exclusivamente sob sigilo interno da equipe autorizada — NÃO PUBLICAR EM ACESSO ABERTO.',
  coverEmailHelpPublic:
    'As listas de disparo em massa (Cco) da aba de listas Cco foram ocultadas integralmente nesta versão pública conforme a LGPD (Lei nº 13.709/2018, Art. 6º III e Art. 46). Envios de comunicação institucional devem utilizar exclusivamente a planilha mestre de uso restrito da equipe.',
  pdfIrreversibleOutputLabel:
    'PDF com tarjamento visual irreversível (sem camada de texto oculto subjacente)',
  pdfArchivalNota:
    'Nota de preservação arquivística: para depósito final no DSpace, a conformidade e validação PDF/A-2b (ex.: veraPDF ou Ghostscript) deve ser confirmada na etapa de preservação digital.',
  cadastralFormRestrictedTitle:
    'Ficha Cadastral Individual detectada — recomendação de Acesso Restrito (LAI Art. 31 §1º I)',
  cadastralFormRestrictedNotice:
    'Este documento reúne simultaneamente CPF, RG, dados bancários (Banco/Agência/Conta) e endereço residencial. Pela Lei de Acesso à Informação (LAI Art. 31 §1º I) e LGPD (Art. 5º II e Art. 6º III), recomenda-se manter esta ficha classificada como Acesso Restrito no acervo, evitando sua publicação integral em repositório aberto. Caso seja necessária uma cópia derivada de referência, todos os campos cadastrais e sensíveis foram sinalizados preservando os rótulos originais.',
} as const;

/** Etiquetas curtas e legíveis gravadas fisicamente sobre as caixas tarjadas em PDF */
export const SHORT_PDF_LEGAL_TAGS: Record<LegalRedactionCategory, string> = {
  DISCENTE_IDENTITY: 'OCULTADO · LGPD Art. 5º II / 11 II "c" (Discente)',
  DISCENTE_INDIRECT_ID: 'OCULTADO · LGPD Art. 7º IV / 12 (ID Indireto)',
  PRIVATE_CONTACT: 'OCULTADO · LGPD Art. 6º III / LAI Art. 31 (Contato)',
  BULK_CONTACT_LIST: 'LISTA OCULTADA · LGPD Art. 6º III / 46 (Cco)',
  SENSITIVE_DOCUMENT_ID: 'OCULTADO · LAI Art. 31 / LGPD Art. 6º III (Dado)',
  SENSITIVE_PERSONAL_DATA: 'OCULTADO · LGPD Art. 5º II / 11 (Sensível)',
  MINOR_PROTECTION: 'OCULTADO · LGPD Art. 14 / ECA Art. 17 (Menor)',
};

export interface DiscenteNamePattern {
  regex: RegExp;
  originalName: string;
  normalizedKey: string;
  kind: 'full' | 'partial';
}

const NAME_PARTICLES = new Set([
  'da', 'de', 'do', 'das', 'dos', 'e', 'd', 'del', 'di', 'van', 'von',
]);

/** Palavras institucionais/geográficas que nunca devem gerar falso positivo como par de nome */
const INSTITUTIONAL_PHRASE_BLACKLIST = new Set([
  'minas gerais',
  'belo horizonte',
  'sete lagoas',
  'santa luzia',
  'santa maria',
  'sao paulo',
  'rio janeiro',
  'espirito santo',
  'ouro preto',
  'memoria viva',
  'acoes afirmativas',
  'afirmacao pos',
  'curso aperfeicoamento',
  'repositorio ufmg',
  'sistema faemg',
  'projeto rota',
  'rota saber',
  'casa africas',
  'instituto dh',
  'cor cultura',
  'educacao politicas',
  'historia cultura',
  'sem lattes',
  'busca web',
  'pasta lattes',
  'lista equipe',
  'lista contatos',
  'emails cursistas',
  'orientacoes afirmacao',
  'relatorio mec',
  'convite oficina',
]);

/**
 * Palavras institucionais, geográficas ou de prosa que NUNCA devem ser absorvidas
 * como sobrenome/cauda logo após a etiqueta de Identidade Discente.
 */
export const TAIL_NON_SURNAME_WORDS = new Set([
  'ufmg', 'uemg', 'ufpr', 'ufam', 'ufop', 'ufv', 'ufjf', 'ufu', 'usp', 'unicamp', 'ufrj', 'unb',
  'uniafro', 'paa', 'cnpq', 'capes', 'fapemig', 'mec', 'neab', 'sme', 'doe', 'faemg', 'sind',
  'lgpd', 'lai', 'cep', 'conep', 'cpf', 'orcid', 'lattes', 'escavador', 'linkedin', 'drive',
  'betim', 'juatuba', 'contagem', 'sabara', 'ibirite', 'lagoas', 'minas', 'gerais', 'belo',
  'horizonte', 'ouro', 'preto', 'parana', 'bahia', 'ceara', 'goias', 'brasil', 'santa', 'luzia',
  'repositorio', 'biblioteca', 'universidade', 'faculdade', 'escola', 'instituto', 'secretaria',
  'prefeitura', 'governo', 'ministerio', 'sistema', 'sindicato', 'programa', 'projeto', 'memoria',
  'viva', 'acoes', 'afirmativas', 'afirmacao', 'curso', 'turma', 'turmas', 'grupo', 'bloco',
  'pos', 'graduacao', 'mestrado', 'doutorado', 'especializacao', 'aperfeicoamento',
  'bolsista', 'bolsistas', 'cursista', 'cursistas', 'aluno', 'aluna', 'alunos', 'alunas',
  'discente', 'discentes', 'docente', 'docentes', 'professor', 'professora', 'coordenacao',
  'coordenador', 'coordenadora', 'orientacao', 'orientacoes', 'orientador', 'orientadora',
  'egresso', 'egressos', 'participante', 'participantes', 'concluinte', 'concluintes',
  'remetente', 'destinatario', 'enviado', 'recebido', 'contato', 'contatos', 'email', 'emails',
  'telefone', 'telefones', 'celular', 'celulares', 'lista', 'listas', 'pasta', 'arquivo',
  'planilha', 'documento', 'fonte', 'nota', 'notas', 'observacao', 'observacoes', 'obs',
  'resumo', 'auditoria', 'status', 'situacao', 'categoria', 'classificacao', 'erro', 'erros',
  'risco', 'alerta', 'atencao', 'divergencia', 'duplicado', 'duplicada', 'homonimo', 'homonima',
  'homonimos', 'homonimas', 'descartado', 'descartada', 'confirmado', 'confirmada',
  'localizado', 'localizada', 'identificado', 'identificada', 'verificado', 'verificada',
  'validado', 'validada', 'atualizado', 'atualizada', 'pendente', 'ativo', 'inativo',
  'original', 'publico', 'publica', 'privado', 'privada', 'restrito', 'restrita', 'interno',
  'publicacao', 'publicacoes', 'dissertacao', 'tese', 'monografia', 'artigo', 'livro',
  'capitulo', 'relatorio', 'convite', 'oficina', 'simposio', 'seminario', 'congresso',
  'encontro', 'jornada', 'pesquisa', 'estudo', 'trabalho', 'registro', 'materia', 'portal',
  'link', 'links', 'perfil', 'perfis', 'busca', 'web', 'nome', 'completo', 'grafia', 'copia',
  'sem', 'com', 'para', 'por', 'pelo', 'pela', 'sobre', 'entre', 'apos', 'antes', 'desde',
  'ate', 'como', 'onde', 'quando', 'quem', 'qual', 'sim', 'nao', 'via', 'ver', 'ref', 'aba',
  'abas', 'celula', 'coluna', 'linha', 'texto', 'dado', 'dados', 'ocultado', 'ocultada',
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro',
  'outubro', 'novembro', 'dezembro', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado',
  'domingo', 'senhor', 'senhora', 'dona', 'prof', 'profa', 'dra', 'dr',
]);

/** Palavras de abertura que precedem nomes de remetentes antes de <email> e não integram o nome */
const SENDER_LEADING_TRIGGERS = new Set([
  'remetente', 'de', 'para', 'por', 'enviado', 'enviada', 'recebido', 'recebida', 'email',
  'e-mail', 'contato', 'usuario', 'nome', 'com', 'sem', 'como', 'tipo', 'ex', 'em', 'no',
  'na', 'nos', 'nas', 'dos', 'das', 'do', 'da', 'e', 'ou', 'via', 'ver', 'cf', 'ref', 'obs',
  'atencao', 'alerta', 'erro', 'falha', 'duplicado', 'original', 'alternativo', 'confirmar',
  'verificar', 'teste', 'lista', 'bloco', 'grupo', 'turma', 'curso', 'bolsista', 'cursista',
  'aluno', 'aluna', 'discente', 'participante', 'egresso', 'egressa', 'docente', 'professor',
  'professora', 'profa', 'prof', 'conta', 'endereco', 'aparece', 'consta', 'cadastrado',
  'cadastrada', 'registrado', 'registrada', 'assinado', 'assinada', 'autoria', 'autor', 'autora',
  'homonimo', 'homonima', 'possivel', 'provavel', 'correspondente', 'vinculado', 'vinculada',
]);

const ACCENT_CHAR_CLASSES: Record<string, string> = {
  a: '[aáàâãä]',
  e: '[eéèêë]',
  i: '[iíìîï]',
  o: '[oóòôõö]',
  u: '[uúùûü]',
  c: '[cç]',
  n: '[nñ]',
};

function foldAscii(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function escapeRegexLiteral(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Remove anotações entre parênteses ou colchetes de nomes indexados
 * (ex.: "Maria Aparecida (1)", "Ana Paula (homônima)", "João Silva [Turma 4]").
 */
export function stripNameAnnotations(rawName: string): string {
  return rawName
    .replace(/\s*[\(\[][^)\]]{1,48}[\)\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converte cada letra acentuável para sua classe de equivalência NFD (insensível a diacríticos),
 * permitindo capturar nomes sem acento em nomes de arquivos .doc/.pdf e texto livre.
 */
function buildAccentInsensitiveToken(token: string): string {
  const base = foldAscii(token);
  let out = '';
  for (const ch of base) {
    if (ACCENT_CHAR_CLASSES[ch]) {
      out += ACCENT_CHAR_CLASSES[ch];
    } else {
      out += escapeRegexLiteral(ch);
    }
  }
  return out;
}

/** Constrói padrão insensível a acentos, caixa e variações simples de separadores */
function buildWordSequencePattern(tokens: string[]): string {
  return tokens
    .map((tok) => {
      // Initial like "D." or "Á." matches "D." or "D" (accent-insensitive)
      if (/^[A-Za-zÀ-ÖØ-öø-ÿ]\.$/.test(tok)) {
        return `${buildAccentInsensitiveToken(tok[0])}\\.?`;
      }
      return buildAccentInsensitiveToken(tok);
    })
    .join('[\\s._-]+');
}

/**
 * Passada 2: constrói padrões determinísticos (insensíveis a acentos/diacríticos) a partir dos
 * nomes completos de discentes (Abas 1, 2 e 3) para ocultar menções em texto livre (Aba 0,
 * Observacoes, Fonte_Drive, Situacao_2026, Abas 5, 6 e 7), excluindo nomes de docentes (Aba 4).
 */
export function buildDiscenteNamePatterns(
  discenteFullNames: string[],
  preservedDocenteNames: string[] = []
): DiscenteNamePattern[] {
  const docenteExactSet = new Set<string>();
  const docentePairSet = new Set<string>();

  for (const rawDoc of preservedDocenteNames) {
    const cleaned = stripNameAnnotations(rawDoc);
    if (!cleaned) continue;
    docenteExactSet.add(foldAscii(cleaned));
    const sig = cleaned
      .split(/\s+/)
      .filter((t) => t.replace(/\./g, '').length >= 2 && !NAME_PARTICLES.has(foldAscii(t)));
    if (sig.length >= 2) {
      docentePairSet.add(foldAscii(`${sig[0]} ${sig[1]}`));
      docentePairSet.add(foldAscii(`${sig[0]} ${sig[sig.length - 1]}`));
    }
  }

  const seenKeys = new Set<string>();
  const patterns: Array<DiscenteNamePattern & { weight: number }> = [];

  const registerPattern = (
    tokens: string[],
    originalName: string,
    kind: 'full' | 'partial'
  ) => {
    const joined = tokens.join(' ');
    const folded = foldAscii(joined);
    if (folded.length < 7) return;
    if (INSTITUTIONAL_PHRASE_BLACKLIST.has(folded)) return;
    if (docenteExactSet.has(folded) || docentePairSet.has(folded)) return;
    if (seenKeys.has(folded)) return;
    seenKeys.add(folded);

    const body = buildWordSequencePattern(tokens);
    // Word-like boundaries that also allow matching inside filenames like "jose conceicao.doc"
    const regex = new RegExp(
      `(?<![A-Za-zÀ-ÖØ-öø-ÿ0-9])${body}(?![A-Za-zÀ-ÖØ-öø-ÿ0-9])`,
      'gi'
    );
    patterns.push({
      regex,
      originalName,
      normalizedKey: folded,
      kind,
      weight: kind === 'full' ? 1000 + joined.length : joined.length,
    });
  };

  const registerAbbrevMiddlePattern = (
    firstToken: string,
    surnameToken: string,
    originalName: string
  ) => {
    const foldedPair = foldAscii(`${firstToken} ${surnameToken}`);
    const key = `abbrev:${foldedPair}`;
    if (foldedPair.length < 7) return;
    if (INSTITUTIONAL_PHRASE_BLACKLIST.has(foldedPair)) return;
    if (docenteExactSet.has(foldedPair) || docentePairSet.has(foldedPair)) return;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    const firstPat = buildAccentInsensitiveToken(firstToken);
    const lastPat = buildAccentInsensitiveToken(surnameToken);
    const particlePat = '(?:[\\s._-]+(?:da|de|do|das|dos|e))?';
    const body = `${firstPat}${particlePat}(?:[\\s._-]+[A-Za-zÀ-ÖØ-öø-ÿ]\\.?){1,2}${particlePat}[\\s._-]+${lastPat}`;
    const regex = new RegExp(
      `(?<![A-Za-zÀ-ÖØ-öø-ÿ0-9])${body}(?![A-Za-zÀ-ÖØ-öø-ÿ0-9])`,
      'gi'
    );
    patterns.push({
      regex,
      originalName,
      normalizedKey: key,
      kind: 'partial',
      // Higher weight than 2-word partials so "Maria A. Souza" consumes whole span at once
      weight: 900 + foldedPair.length,
    });
  };

  for (const rawName of discenteFullNames) {
    const cleaned = stripNameAnnotations(rawName);
    if (cleaned.length < 5) continue;

    const allTokens = cleaned.split(' ').filter(Boolean);
    if (allTokens.length < 2) continue;

    // 1) Exact full name (highest priority, accent-insensitive)
    registerPattern(allTokens, cleaned, 'full');

    // Significant tokens (skip particles like "da/de/dos" and 1-letter initials)
    const sigTokens = allTokens.filter(
      (t) => t.replace(/\./g, '').length >= 3 && !NAME_PARTICLES.has(foldAscii(t))
    );

    // 2) First + Second significant words (e.g. "Michelle Bicalho", "Gleice Cardoso", "Sílvia Regina")
    if (sigTokens.length >= 2) {
      const p1 = [sigTokens[0], sigTokens[1]];
      if (p1.join(' ').length >= 8) {
        registerPattern(p1, cleaned, 'partial');
      }
      // Also capture particle-bridged First + particle + Last (e.g. "Flávia dos Santos")
      const firstIdx = allTokens.indexOf(sigTokens[0]);
      const lastToken = sigTokens[sigTokens.length - 1];
      const lastIdx = allTokens.lastIndexOf(lastToken);
      if (lastIdx > firstIdx + 1 && allTokens.length <= 4) {
        const middle = allTokens.slice(firstIdx + 1, lastIdx);
        if (middle.every((m) => NAME_PARTICLES.has(foldAscii(m)))) {
          registerPattern(allTokens.slice(firstIdx, lastIdx + 1), cleaned, 'partial');
        }
      }
      // 3) First + Last significant words (e.g. "Vilmar Pereira", "Ana Santos" -> require >= 9 chars to avoid short collisions)
      const p2 = [sigTokens[0], lastToken];
      if (sigTokens.length >= 3 && p2.join(' ').length >= 9) {
        registerPattern(p2, cleaned, 'partial');
      }
      // 4) First + Second + Third when 3+ tokens (e.g. "Ana Maria Santos", "Mônica Maria Custódia")
      if (sigTokens.length >= 3) {
        registerPattern([sigTokens[0], sigTokens[1], sigTokens[2]], cleaned, 'partial');
      }
      // 5) First + Second + Last when 4+ tokens
      if (sigTokens.length >= 4) {
        registerPattern([sigTokens[0], sigTokens[1], lastToken], cleaned, 'partial');
      }
      // 6) Abbreviated middle-initial variants (e.g. "Maria A. Souza", "Patrícia A. Rezende", "Ana C. M. Santos")
      for (let k = 1; k < sigTokens.length; k++) {
        registerAbbrevMiddlePattern(sigTokens[0], sigTokens[k], cleaned);
      }
    }
  }

  // Longest / full-name patterns first so full matches always consume before partials
  patterns.sort((a, b) => b.weight - a.weight);

  return patterns.map(({ regex, originalName, normalizedKey, kind }) => ({
    regex,
    originalName,
    normalizedKey,
    kind,
  }));
}

/**
 * Mede o comprimento de uma eventual cauda de sobrenome ou inicial abreviada logo após uma
 * menção nominal discente (ex.: " A. Souza", " da Silva", " Pereira"), parando antes de siglas
 * institucionais (UFMG, UEMG, Sind-UTE), topônimos (Betim), pontuação ou partículas isoladas.
 */
export function findSurnameTailLength(
  text: string,
  startIndex: number,
  preservedDocenteNames?: Set<string>
): number {
  if (startIndex >= text.length) return 0;

  let cursor = startIndex;
  let lastGoodEnd = startIndex;
  let steps = 0;

  while (cursor < text.length && steps < 6) {
    steps += 1;
    const spaceMatch = /^[ \t]+/.exec(text.slice(cursor));
    if (!spaceMatch) break;
    let probe = cursor + spaceMatch[0].length;
    if (probe >= text.length) break;

    // Optional single preposition particle (da/de/do/das/dos) — never include conjunction "e"
    // so lists like "Gleice e Beatriz" or "[OCULTADO] e Coordenação" are never merged.
    const particleMatch = /^(?:da|de|do|das|dos)(?![A-Za-zÀ-ÖØ-öø-ÿ])/i.exec(text.slice(probe));
    if (particleMatch) {
      probe += particleMatch[0].length;
      const spAfterPart = /^[ \t]+/.exec(text.slice(probe));
      if (!spAfterPart) break;
      probe += spAfterPart[0].length;
      if (probe >= text.length) break;
    }

    const tailSlice = text.slice(probe);

    // 1) Abbreviated initial with dot (e.g. "A.", "M.")
    const initMatch = /^([A-ZÀ-Ú]\.)(?![A-Za-zÀ-ÖØ-öø-ÿ0-9])/.exec(tailSlice);
    if (initMatch) {
      lastGoodEnd = probe + initMatch[1].length;
      cursor = lastGoodEnd;
      continue;
    }

    // 2) Title-Case surname token (never matches ALL-CAPS acronyms like UFMG, UEMG, UNIAFRO, MG; supports apostrophes like D'Ávila)
    const wordMatch = /^([A-ZÀ-Ú](?:[a-zà-ú]|['’][A-ZÀ-Úa-zà-ú]){2,})(?![A-Za-zÀ-ÖØ-öø-ÿ0-9])/.exec(tailSlice);
    if (!wordMatch) break;

    const word = wordMatch[1];
    const wordEnd = probe + word.length;

    // Reject hyphenated institutional names like "Sind-UTE", "Pós-Grad", "FAE-UFMG"
    if (text[wordEnd] === '-' && /[A-ZÀ-Ú]/.test(text[wordEnd + 1] ?? '')) {
      break;
    }

    const foldedWord = foldAscii(word);
    if (TAIL_NON_SURNAME_WORDS.has(foldedWord)) {
      break;
    }

    // Never absorb a preserved docente name starting right here
    if (preservedDocenteNames && preservedDocenteNames.size > 0) {
      const lookahead = foldAscii(text.slice(probe, Math.min(text.length, probe + 60)));
      let hitsDocente = false;
      for (const docName of preservedDocenteNames) {
        if (docName.length >= 6 && lookahead.startsWith(docName)) {
          hitsDocente = true;
          break;
        }
      }
      if (hitsDocente) break;
    }

    lastGoodEnd = wordEnd;
    cursor = lastGoodEnd;
  }

  return lastGoodEnd > startIndex ? lastGoodEnd - startIndex : 0;
}

/**
 * Pós-limpeza de segurança: absorve qualquer cauda solta de sobrenome/inicial imediatamente após
 * a etiqueta de Identidade Discente (e funde etiquetas duplicadas adjacentes como "[TAG] [TAG]").
 */
export function absorbDiscenteTagTails(
  text: string,
  discenteTag: string = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag,
  preservedDocenteNames?: Set<string>
): string {
  if (!text || !text.includes(discenteTag)) return text;

  let result = text;
  let searchFrom = 0;

  while (searchFrom < result.length) {
    const idx = result.indexOf(discenteTag, searchFrom);
    if (idx === -1) break;
    const afterTag = idx + discenteTag.length;
    const tailLen = findSurnameTailLength(result, afterTag, preservedDocenteNames);
    if (tailLen > 0) {
      result = result.slice(0, afterTag) + result.slice(afterTag + tailLen);
    }
    searchFrom = afterTag;
  }

  // Collapse accidentally doubled adjacent discente tags separated only by space/particle
  const escapedTag = escapeRegexLiteral(discenteTag);
  const dupTagRe = new RegExp(`${escapedTag}(?:[ \\t]+(?:da|de|do|das|dos))?[ \\t]+${escapedTag}`, 'g');
  result = result.replace(dupTagRe, discenteTag);

  return result;
}

/**
 * Verifica (para autoauditoria pós-tarja) se restou sobrenome ou inicial solta logo após
 * a etiqueta de Identidade Discente.
 */
export function findExposedSurnameTailAfterTag(
  text: string,
  discenteTag: string = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag,
  preservedDocenteNames?: Set<string>
): string | null {
  if (!text || !text.includes(discenteTag)) return null;
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const idx = text.indexOf(discenteTag, searchFrom);
    if (idx === -1) break;
    const afterTag = idx + discenteTag.length;
    const tailLen = findSurnameTailLength(text, afterTag, preservedDocenteNames);
    if (tailLen > 0) {
      return text.slice(afterTag, afterTag + tailLen).trim();
    }
    searchFrom = afterTag;
  }
  return null;
}

export interface NominalSpan {
  start: number;
  end: number;
  matchedText: string;
}

/**
 * Prefixos institucionais/acadêmicos de caixas postais coletivas (ex.: `"Curso de Aperfeiçoamento
 * Ed. Relações Étnico-Raciais" <...>`) que nunca devem ser tarjados como Identidade Discente.
 */
export const INSTITUTIONAL_MAILBOX_PREFIX_RE =
  /^(?:curso\s+de|programa|projeto|coordenacao|secretaria|nucleo|faculdade|departamento|pro-?reitoria|comissao|forum|seminario|oficina|laseb|uniafro|acoes\s+afirmativas|afirmacao)\b/i;

/**
 * Detecta sequências nominais (2 a 5 palavras capitalizadas / iniciais ou minúsculas civis)
 * imediatamente antes de `<email@dominio>` ou `<[OCULTADO: ... Contato Privado]>` (inclusive
 * sem `>` final no fim da linha ou antes de `,`/`;`), preservando docentes e caixas institucionais.
 */
export function findNominalSpansBeforeEmailAngle(
  text: string,
  preservedDocenteNames?: Set<string>
): NominalSpan[] {
  if (!text || !text.includes('<')) return [];

  const angleTargetRe =
    /<(?:(?:mailto:)?[A-Za-z0-9À-ÖØ-öø-ÿ._%+\-]+@[A-Za-z0-9.\-]+|\[OCULTADO:[^\]]+Contato Privado\]|\[TARJADO:[^\]]+\]|█{4,})(?:>|(?=\s*(?:[,;\r\n]|$)))/gi;

  const spans: NominalSpan[] = [];
  let am: RegExpExecArray | null;

  while ((am = angleTargetRe.exec(text)) !== null) {
    // 1) Guard para caixas institucionais entre aspas imediatamente antes de `<`
    //    ex.: "Curso de Aperfeiçoamento Ed. Relações Étnico-Raciais" <curso@exemplo.com>
    let preAngleIdx = am.index;
    while (preAngleIdx > 0 && /[ \t]/.test(text[preAngleIdx - 1])) {
      preAngleIdx -= 1;
    }
    if (preAngleIdx > 0 && /["”'’]/.test(text[preAngleIdx - 1])) {
      const closeCh = text[preAngleIdx - 1];
      const openQuoteRe = closeCh === '"' || closeCh === '”' ? /["“]/ : /['‘]/;
      const searchFloor = Math.max(0, preAngleIdx - 180);
      let openQuoteIdx = -1;
      for (let q = preAngleIdx - 2; q >= searchFloor; q--) {
        const ch = text[q];
        if (ch === '\n' || ch === '\r') break;
        if (openQuoteRe.test(ch)) {
          openQuoteIdx = q;
          break;
        }
      }
      if (openQuoteIdx >= 0) {
        const quotedDisplayName = text.slice(openQuoteIdx + 1, preAngleIdx - 1).trim();
        if (quotedDisplayName && INSTITUTIONAL_MAILBOX_PREFIX_RE.test(foldAscii(quotedDisplayName))) {
          continue;
        }
      }
    }

    let endIdx = am.index;
    // Skip spaces and optional closing quote right before "<"
    while (endIdx > 0 && /[ \t"'‘’“”]/.test(text[endIdx - 1])) {
      endIdx -= 1;
    }
    if (endIdx < 4) continue;

    // Limit scan to current clause before hard delimiters
    const lookbackStart = Math.max(0, endIdx - 160);
    const prefixChunk = text.slice(lookbackStart, endIdx);
    const delimMatch = /[\n\r:;,\|\(\[\]\>—–]|(?:\s-\s)/.exec(
      prefixChunk.split('').reverse().join('')
    );
    const clauseStart = delimMatch
      ? endIdx - delimMatch.index
      : lookbackStart;

    const clause = text.slice(clauseStart, endIdx);

    // 2) Guard para caixas institucionais sem aspas na mesma cláusula antes de `<`
    const trimmedClause = clause
      .replace(/^[\s"'‘’“”]+/, '')
      .replace(/^(?:De|Para|Cc|Cco|From|To|Remetente)\s*:\s*/i, '')
      .trim();
    if (trimmedClause && INSTITUTIONAL_MAILBOX_PREFIX_RE.test(foldAscii(trimmedClause))) {
      continue;
    }

    // Tokenize words with exact offsets inside `text` (permite apóstrofo interno como D'Ávila / Sant'Ana)
    const wordRe = /[A-Za-zÀ-ÖØ-öø-ÿ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]+)*(?:\.)?/g;
    const tokens: Array<{ word: string; start: number; end: number }> = [];
    let wm: RegExpExecArray | null;
    while ((wm = wordRe.exec(clause)) !== null) {
      tokens.push({
        word: wm[0],
        start: clauseStart + wm.index,
        end: clauseStart + wm.index + wm[0].length,
      });
    }
    if (tokens.length < 2) continue;

    // Walk backwards from the token closest to `<`, collecting up to 5 valid capitalized name tokens
    const collected: typeof tokens = [];
    for (let i = tokens.length - 1; i >= 0 && collected.length < 5; i--) {
      const tok = tokens[i];
      // Ensure tokens are separated only by whitespace (no stray symbols)
      if (collected.length > 0) {
        const gap = text.slice(tok.end, collected[0].start);
        if (!/^[ \t]+$/.test(gap)) break;
      }
      const folded = foldAscii(tok.word.replace(/\.$/, ''));
      const isParticle = NAME_PARTICLES.has(folded);
      const isCapitalizedName =
        /^[A-ZÀ-Ú][a-zà-ú]{1,}$/.test(tok.word) ||
        /^[A-ZÀ-Ú][a-zà-ú]*['’][A-ZÀ-Úa-zà-ú]{1,}$/.test(tok.word) ||
        /^[A-ZÀ-Ú]\.$/.test(tok.word) ||
        /^[A-ZÀ-Ú]{2,}$/.test(tok.word);

      if (isParticle) {
        // Particles only valid inside a name (never as the very last token right before `<`)
        if (collected.length === 0) break;
        collected.unshift(tok);
        continue;
      }
      if (!isCapitalizedName) break;
      // Stop if we hit a known non-name trigger word when we already have >= 2 tokens
      if (collected.length >= 2 && SENDER_LEADING_TRIGGERS.has(folded)) break;
      collected.unshift(tok);
    }

    // Strip leading particles & trigger words (e.g. "Remetente", "De", "Para", "Por")
    while (collected.length > 0) {
      const firstFold = foldAscii(collected[0].word.replace(/\.$/, ''));
      if (NAME_PARTICLES.has(firstFold) || SENDER_LEADING_TRIGGERS.has(firstFold)) {
        collected.shift();
      } else {
        break;
      }
    }
    // Strip trailing particles
    while (collected.length > 0) {
      const lastFold = foldAscii(collected[collected.length - 1].word.replace(/\.$/, ''));
      if (NAME_PARTICLES.has(lastFold)) {
        collected.pop();
      } else {
        break;
      }
    }

    let nonParticleTokens = collected.filter(
      (t) => !NAME_PARTICLES.has(foldAscii(t.word.replace(/\.$/, '')))
    );

    // Fallback para nomes civis inteiramente em minúsculas antes de `<email>` (ex.: `carmen gonçalves <...>`)
    if (nonParticleTokens.length < 2) {
      const lowerCollected: typeof tokens = [];
      for (let i = tokens.length - 1; i >= 0 && lowerCollected.length < 5; i--) {
        const tok = tokens[i];
        if (lowerCollected.length > 0) {
          const gap = text.slice(tok.end, lowerCollected[0].start);
          if (!/^[ \t]+$/.test(gap)) break;
        }
        const folded = foldAscii(tok.word.replace(/\.$/, ''));
        const isParticle = NAME_PARTICLES.has(folded);
        const isLowercaseName = /^[a-zà-öø-ÿ]{2,}(?:['’][a-zà-öø-ÿ]{1,})?$/.test(tok.word);

        if (isParticle) {
          if (lowerCollected.length === 0) break;
          lowerCollected.unshift(tok);
          continue;
        }
        if (!isLowercaseName) break;
        if (lowerCollected.length >= 2 && SENDER_LEADING_TRIGGERS.has(folded)) break;
        lowerCollected.unshift(tok);
      }

      while (lowerCollected.length > 0) {
        const firstFold = foldAscii(lowerCollected[0].word.replace(/\.$/, ''));
        if (NAME_PARTICLES.has(firstFold) || SENDER_LEADING_TRIGGERS.has(firstFold)) {
          lowerCollected.shift();
        } else {
          break;
        }
      }
      while (lowerCollected.length > 0) {
        const lastFold = foldAscii(lowerCollected[lowerCollected.length - 1].word.replace(/\.$/, ''));
        if (NAME_PARTICLES.has(lastFold)) {
          lowerCollected.pop();
        } else {
          break;
        }
      }

      const lowerNonParticles = lowerCollected.filter(
        (t) => !NAME_PARTICLES.has(foldAscii(t.word.replace(/\.$/, '')))
      );
      const lowerHasBlockedWord = lowerNonParticles.some((t) => {
        const f = foldAscii(t.word.replace(/\.$/, ''));
        return TAIL_NON_SURNAME_WORDS.has(f) || SENDER_LEADING_TRIGGERS.has(f);
      });
      if (lowerNonParticles.length >= 2 && !lowerHasBlockedWord) {
        collected.length = 0;
        collected.push(...lowerCollected);
        nonParticleTokens = lowerNonParticles;
      }
    }

    if (nonParticleTokens.length < 2) continue;

    // Reject if every non-particle token is an institutional/prose stopword
    if (
      nonParticleTokens.every((t) =>
        TAIL_NON_SURNAME_WORDS.has(foldAscii(t.word.replace(/\.$/, '')))
      )
    ) {
      continue;
    }

    const spanStart = collected[0].start;
    const spanEnd = collected[collected.length - 1].end;
    const matchedText = text.slice(spanStart, spanEnd).trim();
    const foldedFull = foldAscii(matchedText);

    if (foldedFull.length < 5) continue;
    if (INSTITUTIONAL_PHRASE_BLACKLIST.has(foldedFull)) continue;

    // Skip preserved docentes (exact or first+last)
    if (preservedDocenteNames && preservedDocenteNames.size > 0) {
      if (preservedDocenteNames.has(foldedFull)) continue;
      const firstLast = foldAscii(
        `${nonParticleTokens[0].word} ${nonParticleTokens[nonParticleTokens.length - 1].word}`
      );
      let isDocente = false;
      for (const docName of preservedDocenteNames) {
        if (docName === foldedFull || docName.includes(foldedFull)) {
          isDocente = true;
          break;
        }
        const docSig = docName.split(/\s+/).filter((w) => w.length >= 2 && !NAME_PARTICLES.has(w));
        if (docSig.length >= 2 && `${docSig[0]} ${docSig[docSig.length - 1]}` === firstLast) {
          isDocente = true;
          break;
        }
      }
      if (isDocente) continue;
    }

    spans.push({ start: spanStart, end: spanEnd, matchedText });
  }

  return spans;
}

/**
 * Gatilho semântico de lista nominal de discentes (notas de rodapé / observações com `:`):
 * ex.: `Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante a realização do curso:`
 */
export const DISCENTE_LIST_TRIGGER_HEAD_RE =
  /\b(?:alunos?|alunas?|discentes?|cursistas?|bolsistas?|aprovad[oa]s?|reprovad[oa]s?|desistentes?|evadid[oa]s?|concluintes?|selecionad[oa]s?|classificad[oa]s?)\b/i;

/**
 * Gatilhos de listas docentes/institucionais que NÃO devem ser tratados como listas de discentes
 * (ex.: `Coordenação: ...`, `Docentes: ...`, `Professores responsáveis: ...`).
 */
export const DOCENTE_OR_INSTITUTIONAL_LIST_TRIGGER_RE =
  /\b(?:coordena[çc][ãa]o|coordenador(?:es|as?)?|docentes?|professor(?:es|as?)?|orientador(?:es|as?)?|banca|comiss[ãa]o|diretoria|reitoria|inst[âa]ncias?\s+de\s+aprova[çc][ãa]o|equipe\s+t[ée]cnica|palestrantes?|autores?|ministrantes?)\b/i;

/**
 * Palavras estritamente institucionais, acadêmicas ou disciplinares que nunca integram um nome civil
 * numa lista nominal de discentes (impede falsos positivos em títulos, cursos, idiomas e exames).
 */
const NON_PERSON_LIST_WORDS = new Set([
  'ufmg', 'uemg', 'ufpr', 'ufam', 'ufop', 'ufv', 'ufjf', 'ufu', 'usp', 'unicamp', 'ufrj', 'unb',
  'uniafro', 'laseb', 'paa', 'cnpq', 'capes', 'fapemig', 'mec', 'fnde', 'neab', 'sme', 'fae',
  'universidade', 'faculdade', 'escola', 'instituto', 'secretaria', 'prefeitura', 'ministerio',
  'governo', 'reitoria', 'pro-reitoria', 'proreitoria', 'diretoria', 'departamento', 'colegiado',
  'coordenacao', 'coordenador', 'coordenadora', 'orientador', 'orientadora', 'professor',
  'professora', 'prof', 'profa', 'docente', 'docentes', 'discente', 'discentes', 'aluno', 'aluna',
  'alunos', 'alunas', 'bolsista', 'bolsistas', 'cursista', 'cursistas', 'programa', 'projeto',
  'curso', 'turma', 'turmas', 'acoes', 'afirmativas', 'afirmacao', 'memoria', 'viva',
  'exame', 'proficiencia', 'ingles', 'espanhol', 'frances', 'alemao', 'italiano', 'portugues',
  'aprovado', 'aprovada', 'aprovados', 'aprovadas', 'reprovado', 'reprovada', 'reprovados',
  'reprovadas', 'desistente', 'desistentes', 'evadido', 'evadidos', 'concluinte', 'concluintes',
  'observacao', 'observacoes', 'obs', 'nota', 'notas', 'media', 'medias', 'frequencia', 'total',
  'subtotal', 'soma', 'resumo', 'relatorio', 'planilha', 'tabela', 'disciplina', 'modulo',
  'semestre', 'periodo', 'ano', 'durante', 'realizacao', 'pedagogia', 'historia', 'letras',
  'matematica', 'geografia', 'biologia', 'fisica', 'quimica', 'sociologia', 'filosofia',
  'psicologia', 'direito', 'medicina', 'enfermagem', 'educacao', 'graduacao', 'mestrado',
  'doutorado', 'especializacao', 'aperfeicoamento', 'extensao', 'pesquisa', 'ensino',
]);

const DOCENTE_TITLE_BEFORE_NAME_RE =
  /(?:Prof(?:a|ª)?\.?|Professor(?:a)?|Dr(?:a|ª)?\.?|Coord(?:enador(?:a)?)?\.?)\s*$/i;

const NOMINAL_LIST_TOKEN_PATTERN =
  "(?:[A-ZÀ-Ú][a-zà-öø-ÿ]{1,}(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]{1,})?|[A-ZÀ-Ú]\\.|[A-ZÀ-Ú]{2,})";
const NOMINAL_LIST_SEQ_RE = new RegExp(
  `${NOMINAL_LIST_TOKEN_PATTERN}(?:[ \\t]+(?:da|de|do|das|dos|e|DA|DE|DO|DAS|DOS|E)[ \\t]+${NOMINAL_LIST_TOKEN_PATTERN}|[ \\t]+${NOMINAL_LIST_TOKEN_PATTERN}){1,5}`,
  'g'
);

function isPreservedDocenteCandidate(
  candidateText: string,
  nonParticleTokens: string[],
  preservedDocenteNames?: Set<string>
): boolean {
  if (!preservedDocenteNames || preservedDocenteNames.size === 0) return false;
  const foldedFull = foldAscii(candidateText);
  if (preservedDocenteNames.has(foldedFull)) return true;
  const firstLast = foldAscii(
    `${nonParticleTokens[0]} ${nonParticleTokens[nonParticleTokens.length - 1]}`
  );
  for (const docName of preservedDocenteNames) {
    if (docName === foldedFull || docName.includes(foldedFull)) {
      return true;
    }
    const docSig = docName.split(/\s+/).filter((w) => w.length >= 2 && !NAME_PARTICLES.has(w));
    if (docSig.length >= 2 && `${docSig[0]} ${docSig[docSig.length - 1]}` === firstLast) {
      return true;
    }
  }
  return false;
}

function isPlausibleDiscenteListName(
  candidateText: string,
  preservedDocenteNames?: Set<string>
): boolean {
  const trimmed = candidateText.trim();
  if (trimmed.length < 5) return false;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 6) return false;

  const nonParticles = tokens.filter((t) => !NAME_PARTICLES.has(foldAscii(t.replace(/\.$/, ''))));
  if (nonParticles.length < 2) return false;

  // Evita confundir siglas curtas em caixa alta (ex.: "MG SP", "BH MG") com nomes civis
  const allShortUpper = nonParticles.every((t) => /^[A-ZÀ-Ú]{2}$/.test(t));
  if (allShortUpper) return false;

  // Rejeita frases estritamente institucionais, acadêmicas ou de prosa
  const foldedFull = foldAscii(trimmed);
  if (INSTITUTIONAL_PHRASE_BLACKLIST.has(foldedFull)) return false;
  if (INSTITUTIONAL_MAILBOX_PREFIX_RE.test(foldedFull)) return false;

  if (
    nonParticles.some((t) => NON_PERSON_LIST_WORDS.has(foldAscii(t.replace(/\.$/, ''))))
  ) {
    return false;
  }
  if (
    nonParticles.every((t) => TAIL_NON_SURNAME_WORDS.has(foldAscii(t.replace(/\.$/, ''))))
  ) {
    return false;
  }
  if (isPreservedDocenteCandidate(trimmed, nonParticles, preservedDocenteNames)) {
    return false;
  }
  return true;
}

function countLeadingCapNameTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/);
  let nonParticleCount = 0;
  for (const w of words) {
    const clean = w.replace(/[,.;:!?]+$/, '');
    if (!clean) break;
    const f = foldAscii(clean.replace(/\.$/, ''));
    if (NAME_PARTICLES.has(f)) {
      if (nonParticleCount === 0) break;
      continue;
    }
    if (
      /^[A-ZÀ-Ú][a-zà-öø-ÿ]{1,}(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]{1,})?$/.test(clean) ||
      /^[A-ZÀ-Ú]\.$/.test(clean) ||
      /^[A-ZÀ-Ú]{2,}$/.test(clean)
    ) {
      nonParticleCount++;
      if (nonParticleCount >= 2) return nonParticleCount;
    } else {
      break;
    }
  }
  return nonParticleCount;
}

function countTrailingCapNameTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/);
  let nonParticleCount = 0;
  for (let i = words.length - 1; i >= 0; i--) {
    const clean = words[i].replace(/^[,.;:!?]+/, '');
    if (!clean) break;
    const f = foldAscii(clean.replace(/\.$/, ''));
    if (NAME_PARTICLES.has(f)) {
      if (nonParticleCount === 0) break;
      continue;
    }
    if (
      /^[A-ZÀ-Ú][a-zà-öø-ÿ]{1,}(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]{1,})?$/.test(clean) ||
      /^[A-ZÀ-Ú]\.$/.test(clean) ||
      /^[A-ZÀ-Ú]{2,}$/.test(clean)
    ) {
      nonParticleCount++;
      if (nonParticleCount >= 2) return nonParticleCount;
    } else {
      break;
    }
  }
  return nonParticleCount;
}

function splitListChunkOnConjunctionE(chunk: string): string[] {
  const parts: string[] = [];
  const eRe = /([ \t]+e[ \t]+)/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = eRe.exec(chunk)) !== null) {
    const left = chunk.slice(lastIdx, m.index);
    const right = chunk.slice(m.index + m[0].length);
    if (countTrailingCapNameTokens(left) >= 2 && countLeadingCapNameTokens(right) >= 2) {
      parts.push(left, m[0]);
      lastIdx = m.index + m[0].length;
    }
  }
  parts.push(chunk.slice(lastIdx));
  return parts;
}

/**
 * Tarja sequências nominais civis de discentes (2 a 6 tokens capitalizados, permitindo partículas
 * `da/de/do/das/dos/e` e sufixos como `Junior`/`Júnior`/`Filho`/`Neto`) em segmentos de lista
 * separados por `,`, `;`, ` e `, ` além de `, `/` ou quebra de linha, preservando conectivos,
 * pontuação e qualificadores temáticos entre parênteses (ex.: `(espanhol)`, `(inglês)`).
 */
export function redactNominalDiscenteListSegment(
  segment: string,
  discenteTag: string = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag,
  preservedDocenteNames?: Set<string>
): string {
  if (!segment || segment.trim().length < 5) return segment;

  // Protege etiquetas já aplicadas ([OCULTADO:...], [TARJADO:...], [LISTA OCULTADA:...])
  // e qualificadores entre parênteses (ex.: (espanhol), (inglês), (francês), (aprovado))
  const protectedTokens: string[] = [];
  const masked = segment.replace(
    /\[(?:OCULTADO|TARJADO|LISTA OCULTADA):[^\]]+\]|\([^()\r\n]{1,60}\)/g,
    (match) => {
      const idx = protectedTokens.length;
      protectedTokens.push(match);
      return `\uE000${idx}\uE001`;
    }
  );

  // Divide preservando separadores explícitos de lista
  const hardParts = masked.split(
    /([,;/\r\n]+|\bal[ée]m\s+de\b|\bbem\s+como\b|\bassim\s+como\b)/gi
  );

  const rebuilt = hardParts
    .map((part, idx) => {
      // Índices ímpares são os separadores capturados pelo split -> preservar exatamente
      if (idx % 2 === 1) return part;
      if (!part || part.trim().length < 5) return part;

      const subParts = splitListChunkOnConjunctionE(part);
      return subParts
        .map((sub, subIdx) => {
          if (subIdx % 2 === 1) return sub; // separador ` e `
          if (!sub || sub.trim().length < 5) return sub;

          NOMINAL_LIST_SEQ_RE.lastIndex = 0;
          return sub.replace(NOMINAL_LIST_SEQ_RE, (match, offset: number, fullSub: string) => {
            const before = fullSub.slice(Math.max(0, offset - 24), offset);
            if (DOCENTE_TITLE_BEFORE_NAME_RE.test(before)) return match;
            if (!isPlausibleDiscenteListName(match, preservedDocenteNames)) return match;
            return discenteTag;
          });
        })
        .join('');
    })
    .join('');

  return rebuilt.replace(/\uE000(\d+)\uE001/g, (_, idxStr: string) => {
    return protectedTokens[Number(idxStr)] ?? '';
  });
}

/**
 * Pós-regras determinísticas de texto livre no perfil PUBLICO_ANONIMIZADO:
 * 1) Substitui remetentes nominais antes de `<[OCULTADO: ... Contato Privado]>`
 * 2) Substitui pasta nominal `pasta 'XXXX' em Orientações`
 * 3) Substitui nome completo expandido após `Nome completo confirmado na publicação:`
 * 4) Substitui listas nominais inline após gatilho explícito de lista discente com `:` (MV-DOC-166)
 * 5) Absorve caudas soltas de sobrenome/inicial após a etiqueta de Identidade Discente
 */
export function applyPublicDiscenteFreeTextPostRules(
  text: string,
  discenteTag: string = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag,
  preservedDocenteNames?: Set<string>
): string {
  if (!text) return text;
  let out = text;

  // 1) Personal folder reference: pasta 'XXXX' em Orientações
  out = out.replace(
    /(\bpasta\s+['"‘’“”])([^'"‘’“”\n]{2,48})(['"‘’“”]\s+em\s+Orienta[çc][õo]es\b)/gi,
    (full, prefix: string, folderName: string, suffix: string) => {
      const cleaned = folderName.trim();
      const folded = foldAscii(cleaned);
      if (
        cleaned.length < 3 ||
        cleaned.includes('[OCULTADO:') ||
        TAIL_NON_SURNAME_WORDS.has(folded) ||
        INSTITUTIONAL_PHRASE_BLACKLIST.has(folded)
      ) {
        return full;
      }
      return `${prefix}${discenteTag}${suffix}`;
    }
  );

  // 2) Expanded full name after "Nome completo confirmado na publicação:" / "Nome completo localizado em XX:" / "Homônimo(a)"
  out = out.replace(
    /(\b(?:Nome\s+completo\s+(?:confirmado|localizado)(?:\s+(?:em|na|no)\s+[A-Za-zÀ-Úà-ú0-9\s\-]{2,28})?|Hom[ôo]nim[oa](?:\s+descartad[oa])?)\s*[:\-]?\s+)([A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+(?:\s+(?:da|de|do|das|dos|e|DA|DE|DO|DAS|DOS|E|[A-ZÀ-Ú]\.|[A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+)){1,6})(?=\s|$|[,.;|)\(\[])/g,
    (full, prefix: string, nameCandidate: string) => {
      const trimmed = nameCandidate.trim();
      if (trimmed.includes('[OCULTADO:')) return full;
      const nonParticles = trimmed
        .split(/\s+/)
        .filter((t) => !NAME_PARTICLES.has(foldAscii(t)));
      if (nonParticles.length < 2 || !nonParticles.every((t) => /^[A-ZÀ-Ú]/.test(t))) {
        return full;
      }
      if (nonParticles.every((t) => TAIL_NON_SURNAME_WORDS.has(foldAscii(t)))) {
        return full;
      }
      if (preservedDocenteNames?.has(foldAscii(trimmed))) return full;
      return `${prefix}${discenteTag}`;
    }
  );

  // 3) Sender nominal sequence immediately before `<[OCULTADO: ... Contato Privado]>`
  const senderSpans = findNominalSpansBeforeEmailAngle(out, preservedDocenteNames);
  if (senderSpans.length > 0) {
    let rebuilt = '';
    let cursor = 0;
    for (const sp of senderSpans) {
      if (sp.start < cursor) continue;
      rebuilt += out.slice(cursor, sp.start) + discenteTag;
      cursor = sp.end;
    }
    rebuilt += out.slice(cursor);
    out = rebuilt;
  }

  // 3b) Absorb leading first name(s) between "Homônimo(a)" and a partially captured discente tag
  // (e.g. "Homônimo Júlio [OCULTADO: ... Identidade Discente]" -> "Homônimo [OCULTADO: ... Identidade Discente]")
  if (out.includes(discenteTag)) {
    const escapedTagForHom = escapeRegexLiteral(discenteTag);
    const homonimoPrefixTagRe = new RegExp(
      `(\\bHom[ôo]nim[oa](?:\\s+descartad[oa])?(?:\\s+de)?\\s*[:\\-]?\\s+)((?:[A-ZÀ-Ú][a-zà-ú]{1,}(?:\\s+(?:da|de|do|das|dos|e))?\\s+){1,3})(${escapedTagForHom})`,
      'g'
    );
    out = out.replace(homonimoPrefixTagRe, (full, prefix: string, middle: string, tag: string) => {
      const tokens = middle
        .trim()
        .split(/\s+/)
        .filter((t) => !NAME_PARTICLES.has(foldAscii(t)));
      if (tokens.length === 0) return full;
      if (tokens.every((t) => TAIL_NON_SURNAME_WORDS.has(foldAscii(t)))) return full;
      return `${prefix}${tag}`;
    });
  }

  // 3c) Lista nominal inline de discentes após gatilho explícito seguido de `:` (MV-DOC-166)
  //     ex.: `Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante o curso: Aurea Carolina, ...`
  const inlineDiscenteListTriggerRe =
    /((?:^|\n)[^\r\n]{0,180}\b(?:alunos?|alunas?|discentes?|cursistas?|bolsistas?|aprovad[oa]s?|reprovad[oa]s?|desistentes?|evadid[oa]s?|concluintes?)\b[^\r\n:]{0,140}:)([^\r\n]+)/gi;
  out = out.replace(inlineDiscenteListTriggerRe, (full, prefix: string, tail: string) => {
    if (!tail || tail.trim().length < 5) return full;
    if (DOCENTE_OR_INSTITUTIONAL_LIST_TRIGGER_RE.test(prefix)) return full;
    const hasPluralOrObsCue =
      /\b(?:obs\.?|observa[çc][õo]es?|nota|lista|rela[çc][ãa]o|nomes|alunos|alunas|discentes|cursistas|bolsistas|aprovad[oa]s|reprovad[oa]s|desistentes|evadid[oa]s|concluintes)\b/i.test(
        prefix
      );
    if (!hasPluralOrObsCue) return full;
    const redactedTail = redactNominalDiscenteListSegment(tail, discenteTag, preservedDocenteNames);
    return redactedTail !== tail ? `${prefix}${redactedTail}` : full;
  });

  // 4) Absorb loose surname/initial tails right after discente tag
  out = absorbDiscenteTagTails(out, discenteTag, preservedDocenteNames);

  return out;
}

/**
 * Reescreve células contraditórias da aba de capa (`0_INSTRUCOES_E_RESUMO`):
 * - A1: substitui `RESTRITO —` / `RESTRITO` por `PÚBLICO ANONIMIZADO —` no perfil público
 * - B4 (Proteção de Dados / LGPD): atualiza a nota herdada da planilha restrita para declarar
 *   a anonimização LGPD/LAI efetivamente aplicada
 * - Banner `NÃO PUBLICAR | ARQUIVO ÚNICO RESTRITO`: substitui pelo aviso coerente do perfil
 */
export function transformSummaryCoverCell(
  cellRef: string | undefined,
  text: string,
  leftLabel: string | undefined,
  profile: 'PUBLICO_ANONIMIZADO' | 'INTERNO_SEM_CONTATOS'
): string | null {
  if (!text) return null;
  const refUpper = (cellRef ?? '').toUpperCase();
  const colLetters = refUpper.replace(/\d+$/, '');
  const isColA = colLetters === 'A';
  const isPublic = profile === 'PUBLICO_ANONIMIZADO';

  // 1) Cover LGPD note (B4 or non-A column in row labeled "Proteção de Dados (LGPD)" / "Nota_LGPD")
  const isLgpdRow =
    refUpper === 'B4' ||
    (!isColA && /prote[çc][ãa]o\s+de\s+dados|\blgpd\b/i.test(leftLabel ?? ''));
  const looksLikeRestrictedLgpdNote =
    /(?:cont[ée]m|possui|re[úu]ne|armazena).*(?:dados\s+pessoais|nomes|e-?mails|telefones)/i.test(
      text
    ) ||
    /(?:uso\s+restrito|n[ãa]o\s+(?:deve\s+ser\s+)?publicar|acesso\s+restrito|sigilo)/i.test(text);

  if (isLgpdRow && (refUpper === 'B4' || looksLikeRestrictedLgpdNote)) {
    return isPublic ? UI_LEGAL_NOTICES.coverLgpdNotePublic : UI_LEGAL_NOTICES.coverLgpdNoteInternal;
  }

  // 1b) Cover email dispatch instructions strictly on B5 (never overwrite label in A5!)
  const isEmailHelpRow =
    refUpper === 'B5' ||
    (colLetters === 'B' &&
      /como\s+enviar\s+e-?mails?|disparo\s+de\s+e-?mails?|envio\s+em\s+massa/i.test(leftLabel ?? ''));
  if (isPublic && isEmailHelpRow) {
    return UI_LEGAL_NOTICES.coverEmailHelpPublic;
  }

  // 2) Explicit restricted banner (B2/B3 etc.)
  if (/N[ÃA]O\s+PUBLICAR|ARQUIVO\s+[ÚU]NICO\s+RESTRITO/i.test(text)) {
    return isPublic ? UI_LEGAL_NOTICES.coverBannerPublic : UI_LEGAL_NOTICES.coverBannerInternal;
  }

  // 3) Cover title A1 (or any title cell beginning with RESTRITO)
  if (isPublic && (refUpper === 'A1' || /^\s*RESTRITO\b/i.test(text))) {
    if (/\bRESTRITO\b/i.test(text)) {
      return text
        .replace(/\bARQUIVO\s+[ÚU]NICO\s+RESTRITO\b/gi, 'ARQUIVO DERIVADO PÚBLICO ANONIMIZADO')
        .replace(/\bUSO\s+RESTRITO\b/gi, 'ACESSO PÚBLICO ANONIMIZADO')
        .replace(/\bRESTRITO\b/gi, 'PÚBLICO ANONIMIZADO');
    }
  }

  return null;
}

/**
 * Remove rótulos de sigilo (`Restrito`, `Confidencial`, `Sigiloso`) em QUALQUER posição do nome
 * de arquivo (início, meio ou fim — inclusive cercados por `_` e `-`) ao gerar versão pública.
 */
export function sanitizePublicFilenameBase(baseName: string): string {
  return baseName
    .replace(/(?<![A-Za-z0-9])(?:RESTRITO|CONFIDENCIAL|SIGILOSO)(?![A-Za-z0-9])[-_\s]?/gi, '')
    .replace(/-{2,}/g, '-')
    .replace(/_{2,}/g, '_')
    .replace(/_-|-_/g, '_')
    .replace(/^[-_\s]+|[-_\s]+$/g, '');
}

const FILENAME_INSTITUTIONAL_STOPWORDS = new Set([
  'mv', 'doc', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'odt', 'ods', 'odp',
  'curso', 'cursos', 'dados', 'dado', 'ficha', 'fichas', 'relatorio', 'relatorios',
  'bolsista', 'bolsistas', 'discente', 'discentes', 'estudante', 'estudantes',
  'aluno', 'aluna', 'alunos', 'alunas', 'cursista', 'cursistas', 'egresso', 'egressos',
  'projeto', 'projetos', 'programa', 'programas', 'plano', 'planos', 'termo', 'termos',
  'trabalho', 'trabalhos', 'cadastro', 'cadastros', 'monitoramento', 'cooperacao',
  'ufmg', 'uemg', 'uniafro', 'fnde', 'fundep', 'proex', 'prpq', 'cenex', 'cnpq', 'capes', 'mec', 'fae',
  'anexo', 'anexos', 'lista', 'listas', 'ata', 'atas', 'documento', 'documentos',
  'publico', 'anonimizado', 'tarjado', 'interno', 'restrito', 'confidencial', 'sigiloso',
  'pedagogia', 'letras', 'historia', 'direito', 'educacao', 'ciencias', 'sociais',
  'matematica', 'biologia', 'geografia', 'filosofia', 'psicologia', 'medicina',
  'enfermagem', 'engenharia', 'quimica', 'fisica', 'artes', 'musica', 'teatro',
  'danca', 'cinema', 'design', 'comunicacao', 'jornalismo', 'administracao', 'economia',
  'contabilidade', 'turismo', 'esporte', 'saude', 'brasil', 'minas', 'gerais',
  'belo', 'horizonte', 'campus', 'pampulha', 'federal', 'estadual', 'universidade',
  'faculdade', 'instituto', 'departamento', 'colegiado', 'coordenacao', 'secretaria',
  'diretoria', 'reitoria', 'escola', 'nucleo', 'centro', 'grupo', 'equipe',
  'comissao', 'conselho', 'camara', 'orgao', 'entidade', 'proponente', 'concedente',
  'executor', 'atividade', 'atividades', 'avaliacao', 'aprovacao', 'participacao',
  'frequencia', 'presenca', 'observacoes', 'justificativa', 'orcamento', 'cronograma',
  'relacao', 'folha', 'pagamento', 'bolsa', 'bolsas', 'auxilio', 'edital', 'chamada',
  'selecao', 'inscricao', 'matricula', 'periodo', 'semestre', 'turno', 'turma',
  'modalidade', 'orientador', 'orientacao', 'docente', 'docentes', 'professor', 'professora',
  'coordenador', 'coordenadora', 'pesquisa', 'extensao', 'ensino', 'formacao',
  'afirmativa', 'afirmativas', 'acoes', 'memoria', 'viva', 'acervo', 'arquivo',
  'digital', 'copia', 'derivada', 'certidao', 'tecnica', 'auditoria', 'versao',
  'final', 'inicial', 'parcial', 'anual', 'mensal', 'trimestral', 'semestral',
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro', 'diretorio', 'contatos', 'contato',
  'meus', 'pessoais', 'pessoal', 'individual', 'simplificado', 'geral', 'parte',
]);

const FILENAME_NAME_CONNECTORS = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

function escapeRegExpLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Remove nomes de discentes/bolsistas presentes no nome-base de arquivos (ex.: `MV-DOC-062_Maria_Silva`)
 * no perfil `PUBLICO_ANONIMIZADO`, evitando vazamento da identidade discente no nome do arquivo
 * exportado ou na Certidão Técnica do PDF derivado.
 */
export function sanitizeDiscenteNamesFromFilenameBase(
  asciiBase: string,
  discenteNames: string[],
  preservedDocenteNames: string[] = [],
  options?: { stripSingleTokens?: boolean }
): string {
  if (!asciiBase || discenteNames.length === 0) return asciiBase;

  const docenteFoldSet = new Set(
    preservedDocenteNames.map((n) => foldAscii(n.trim())).filter(Boolean)
  );
  const docenteTokens = new Set<string>();
  for (const dn of docenteFoldSet) {
    for (const tok of dn.split(/\s+/)) {
      if (tok.length >= 4 && !FILENAME_NAME_CONNECTORS.has(tok)) {
        docenteTokens.add(tok);
      }
    }
  }

  let out = asciiBase;
  const stripSingleTokens = Boolean(options?.stripSingleTokens);

  const stripPattern = (re: RegExp) => {
    out = out.replace(re, '_');
  };

  for (const rawName of discenteNames) {
    const folded = foldAscii(rawName.replace(/[^A-Za-zÀ-ÿ\s'-]+/g, ' ')).trim();
    if (!folded || folded.length < 4) continue;
    if (docenteFoldSet.has(folded)) continue;

    const rawTokens = folded
      .split(/[\s'-]+/)
      .map((t) => t.replace(/[^a-z0-9]/g, ''))
      .filter(Boolean);
    const sigTokens = rawTokens.filter(
      (t) => t.length >= 3 && !FILENAME_NAME_CONNECTORS.has(t)
    );
    if (sigTokens.length === 0) continue;

    // 1) Nome completo com separadores opcionais (_, -, espaço, ponto ou colado em CamelCase)
    if (rawTokens.length >= 2) {
      const fullPattern = rawTokens.map(escapeRegExpLiteral).join('[\\s_.-]*');
      stripPattern(new RegExp(`(?<![A-Za-z0-9])${fullPattern}(?![A-Za-z0-9])`, 'gi'));
    }

    // 2) Sequências de 2+ tokens significativos (ex.: primeiro + último, primeiro + segundo)
    if (sigTokens.length >= 2) {
      const pairs: string[][] = [
        [sigTokens[0], sigTokens[sigTokens.length - 1]],
        [sigTokens[0], sigTokens[1]],
      ];
      if (sigTokens.length >= 3) {
        pairs.push([sigTokens[1], sigTokens[sigTokens.length - 1]]);
      }
      for (const pair of pairs) {
        const pairPat = `${escapeRegExpLiteral(pair[0])}(?:[\\s_.-]+(?:d[aeo]s?|e))?[\\s_.-]*${escapeRegExpLiteral(pair[1])}`;
        stripPattern(new RegExp(`(?<![A-Za-z0-9])${pairPat}(?![A-Za-z0-9])`, 'gi'));
      }
    }

    // 3) Em fichas/relatórios individuais de discente, também remover primeiro nome / sobrenomes
    //    isolados no nome do arquivo (exceto stopwords institucionais ou tokens de docentes preservados)
    if (stripSingleTokens) {
      for (const tok of sigTokens) {
        if (tok.length < 4) continue;
        if (FILENAME_INSTITUTIONAL_STOPWORDS.has(tok)) continue;
        if (docenteTokens.has(tok)) continue;
        stripPattern(new RegExp(`(?<![A-Za-z0-9])${escapeRegExpLiteral(tok)}(?![A-Za-z0-9])`, 'gi'));
      }
    }
  }

  // Limpar preposições órfãs resultantes da remoção do nome (ex.: "MV-DOC-062_da_" -> "MV-DOC-062")
  if (out !== asciiBase) {
    out = out
      .replace(/(?:^|[_\-\s])(?:d[aeo]s?|e)(?=[_\-\s]|$)/gi, '_')
      .replace(/-{2,}/g, '-')
      .replace(/_{2,}/g, '_')
      .replace(/_-|-_/g, '_')
      .replace(/^[-_.\s]+|[-_.\s]+$/g, '');
  }
  return out;
}

/**
 * Normaliza nome de arquivo canônico ASCII para cópias derivadas (.xlsx, .docx, .pdf),
 * removendo acentos, rótulos de sigilo e eventuais nomes discentes no perfil público,
 * aplicando o sufixo normativo.
 */
export function normalizeAsciiFilename(
  originalName: string,
  profile: 'INTERNO_SEM_CONTATOS' | 'PUBLICO_ANONIMIZADO',
  forcedExtension?: string,
  options?: {
    discenteNames?: string[];
    preservedDocenteNames?: string[];
    stripSingleNameTokens?: boolean;
  }
): string {
  const extMatch = originalName.match(/\.([a-z0-9]{2,5})$/i);
  const ext = (forcedExtension ?? extMatch?.[1] ?? 'xlsx').replace(/^\./, '').toLowerCase();
  const baseRaw = originalName.replace(/\.[a-z0-9]{2,5}$/i, '');
  let ascii = baseRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

  if (profile === 'PUBLICO_ANONIMIZADO') {
    ascii = sanitizePublicFilenameBase(ascii);
    if (options?.discenteNames && options.discenteNames.length > 0) {
      ascii = sanitizeDiscenteNamesFromFilenameBase(
        ascii,
        options.discenteNames,
        options.preservedDocenteNames,
        { stripSingleTokens: options.stripSingleNameTokens }
      );
    }
  }
  if (!ascii) ascii = 'documento';

  const suffix =
    profile === 'PUBLICO_ANONIMIZADO' ? '_publico_anonimizado' : '_tarjado_interno';
  return `${ascii}${suffix}.${ext}`;
}

/**
 * Higieniza o campo `Documento de origem` exibido na Certidão Técnica do PDF derivado no perfil
 * `PUBLICO_ANONIMIZADO`, impedindo que um nome de discente/bolsista presente no nome do arquivo
 * original (ex.: `MV-DOC-062_Maria_Silva.docx`) vaze na página da Certidão.
 */
export function sanitizeOriginalFilenameForCertificate(
  originalFileName: string,
  redactedFileName: string,
  profile: 'INTERNO_SEM_CONTATOS' | 'PUBLICO_ANONIMIZADO',
  discenteNames?: string[],
  preservedDocenteNames?: string[]
): string {
  if (profile !== 'PUBLICO_ANONIMIZADO' || !originalFileName) {
    return originalFileName;
  }

  const extMatch = originalFileName.match(/(\.[a-z0-9]{2,5})$/i);
  const origExt = extMatch?.[1] ?? '';
  const origBaseRaw = origExt ? originalFileName.slice(0, -origExt.length) : originalFileName;

  // 1) Se nomes discentes foram informados, remover do nome de origem
  if (discenteNames && discenteNames.length > 0) {
    const asciiOrig = origBaseRaw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    const cleaned = sanitizeDiscenteNamesFromFilenameBase(
      sanitizePublicFilenameBase(asciiOrig),
      discenteNames,
      preservedDocenteNames,
      { stripSingleTokens: true }
    );
    if (cleaned !== sanitizePublicFilenameBase(asciiOrig)) {
      return `${cleaned || 'documento_discente'}${origExt}`;
    }
  }

  // 2) Se o nome do arquivo tarjado derivado já teve segmentos nominais removidos em relação ao original,
  //    adotar a base já sanitizada para não reintroduzir o nome discente na Certidão Técnica
  const redactedBase = redactedFileName
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/(?:_publico_anonimizado|_tarjado_interno|_tarjado)$/i, '');
  const normalizedOrigBase = sanitizePublicFilenameBase(
    origBaseRaw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
  );

  if (
    redactedBase &&
    normalizedOrigBase &&
    redactedBase.length < normalizedOrigBase.length
  ) {
    const origToks = new Set(
      normalizedOrigBase
        .toLowerCase()
        .split(/[_\-.]+/)
        .filter(Boolean)
    );
    const redToks = redactedBase
      .toLowerCase()
      .split(/[_\-.]+/)
      .filter(Boolean);
    const isSubsetOrFallback =
      redactedBase === 'documento' ||
      (redToks.length > 0 && redToks.every((t) => origToks.has(t)));
    if (isSubsetOrFallback) {
      return `${redactedBase}${origExt}`;
    }
  }

  return originalFileName;
}

/** Identifica a coluna Observacoes (usada pela opção LGPD Art. 12 no perfil público) */
export function isObservationsColumn(header?: string): boolean {
  if (!header) return false;
  const h = foldAscii(header.trim());
  return /^observac(?:ao|oes)$/.test(h) || /^obs\.?$/.test(h);
}

/**
 * Aplica a lista de padrões nominais discentes em texto livre preservando URLs.
 */
export function redactDiscenteNamesInFreeText(
  text: string,
  patterns: DiscenteNamePattern[],
  replacement: string = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag
): string {
  if (!text || patterns.length === 0) return text;
  let result = text;
  for (const pat of patterns) {
    const re = new RegExp(pat.regex.source, pat.regex.flags);
    result = result.replace(re, replacement);
  }
  return result;
}

export interface SummaryFormulaDecision {
  keepAsFormula: boolean;
  frozenValue?: number;
}

const DISCENTE_SHEET_IN_FORMULA_RE =
  /['"]?(?:1_alunos|2_cursistas|3_bolsistas|[^!'"]*(?:alunos?|cursistas?|bolsistas?|discentes?))[^!'"]*['"]?!/i;

const DOCENTE_SHEET_IN_FORMULA_RE =
  /['"]?[^!'"]*(?:docentes?|coordenac)[^!'"]*['"]?!/i;

/**
 * Extrai o nome da aba e a letra da coluna referenciados em uma fórmula COUNTIF/COUNTIFS de Lattes
 * (ex.: `COUNTIF('1_Alunos_Afirmacao_na_Pos'!K:K,"*lattes.cnpq.br*")` -> `{ sheetName: '1_Alunos_Afirmacao_na_Pos', colLetter: 'K' }`).
 */
export function extractLattesFormulaTarget(
  formula: string
): { sheetName: string; colLetter?: string } | null {
  const m = formula.match(
    /COUNTIFS?\s*\(\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z0-9_.\-]+))!\$?([A-Z]+)(?:\d*:\$?[A-Z]+\d*)?/i
  );
  if (!m) return null;
  const sheetName = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  if (!sheetName) return null;
  return {
    sheetName,
    colLetter: m[4]?.toUpperCase(),
  };
}

/**
 * Na Aba 0 (0_INSTRUCOES_E_RESUMO), fórmulas COUNTIF que buscam "*lattes.cnpq.br*"
 * em colunas K das abas discentes (B12, B16, B20) cairiam para 0 ao recalcular no Excel
 * após o tarjamento dos URLs de discentes. Esta função congela o valor numérico em cache
 * (ou usa `fallbackCount` pré-contado programaticamente quando `cachedValue` é undefined),
 * mantendo todas as demais fórmulas vivas (COUNTA, [OK]*, aba de docentes/coordenação).
 */
export function fixSummaryLattesFormula(
  formula: string,
  cachedValue: string | number | null | undefined,
  fallbackCount?: number
): SummaryFormulaDecision {
  const cleanedFormula = formula.trim();
  if (!cleanedFormula) return { keepAsFormula: true };

  const isLattesCountIf =
    /COUNTIFS?\s*\(/i.test(cleanedFormula) &&
    /lattes\.cnpq\.br/i.test(cleanedFormula);

  if (!isLattesCountIf) {
    return { keepAsFormula: true };
  }

  // Docentes preservam seus URLs de Lattes: fórmula permanece viva!
  if (DOCENTE_SHEET_IN_FORMULA_RE.test(cleanedFormula)) {
    return { keepAsFormula: true };
  }

  if (DISCENTE_SHEET_IN_FORMULA_RE.test(cleanedFormula)) {
    const parsed =
      typeof cachedValue === 'number'
        ? cachedValue
        : cachedValue !== null && cachedValue !== undefined && String(cachedValue).trim() !== ''
          ? Number(String(cachedValue).trim())
          : NaN;
    if (Number.isFinite(parsed)) {
      return { keepAsFormula: false, frozenValue: parsed };
    }
    if (typeof fallbackCount === 'number' && Number.isFinite(fallbackCount)) {
      return { keepAsFormula: false, frozenValue: fallbackCount };
    }
  }

  return { keepAsFormula: true };
}
