# SPEC.md — Programa Memória Viva: Tarjamento e Anonimização Documental (UEMG / FAE-UFMG)

> **Especificação Técnica e Arquivística Oficial**  
> **Concepção e desenvolvimento:** Emiliano Lima de Araújo  
> **Contexto institucional:** Projeto Memória Viva e Formação Docente Antirracista (UEMG Divinópolis / FAE-UFMG)  
> **Status:** Especificação normativa de referência para manutenção, auditoria e evolução do sistema.

---

## 1. Propósito e Princípio Inviolável de Privacidade

O **Programa Memória Viva — Tarjamento e Anonimização Documental** é uma aplicação web editorial-arquivística destinada à curadoria, revisão humana, tarjamento padronizado e anonimização de acervos documentais acadêmicos, administrativos, financeiros e iconográficos produzidos no âmbito das ações afirmativas e da formação docente antirracista (UEMG / FAE-UFMG).

### Princípio Inviolável — Processamento 100% Local no Navegador
- **Todo processamento ocorre estritamente no navegador do pesquisador (`client-side`).**
- **Nenhum documento, imagem, texto extraído, nome civil, metadado ou relatório de auditoria é enviado a servidores externos ou APIs de terceiros.**
- O reconhecimento óptico de caracteres (OCR) em imagens escaneadas é executado localmente via WebAssembly (`tesseract.js`, idioma `por`), mantendo a garantia integral de processamento local.
- Não há chamadas a LLMs ou APIs externas no fluxo documental.

---

## 2. Mapa da Arquitetura (`src/`)

```text
src/
├── main.tsx                                   # Ponto de entrada React 19 + Vite
├── index.css                                  # Tailwind CSS v4 + tema editorial-arquivístico
├── App.tsx                                    # Shell fino de layout, roteamento de formatos e modais
│
├── core/                                      # Núcleo compartilhado puro (zero acoplamento entre formatos)
│   ├── hash.ts                                # Cálculo centralizado de SHA-256 local via Web Crypto API
│   ├── redactionTypes.ts                      # Tipos e constantes compartilhados de perfis, opções e auditoria
│   ├── patterns.ts                            # Regexes endurecidas compartilhadas e validador de CPF brasileiro
│   ├── spreadsheetRules.ts                    # Classificação compartilhada de colunas e abas tabulares
│   └── paragraphRedactor.ts                   # Motor puro de tarjamento textual de parágrafos (reutilizado por .docx/.pptx/.odf/.csv/.pdf)
│
├── hooks/                                     # Hooks dedicados de estado e fluxos de tarjamento/exportação
│   ├── useOfficeRedactionFlow.ts              # Estado, revisão, atalhos, autoauditoria e exportação Office/ODF/CSV/legado
│   ├── usePdfRedactionFlow.ts                 # Estado de análise, caixas, reanálise e queima seletiva de PDF
│   └── useImageRedactionFlow.ts               # Estado de imagem, rotação 90°, OCR local, histórico undo e caixas visuais
│
├── engine/                                    # Motor genérico de análise, revisão espelhada e verificação
│   ├── types.ts                               # Tipos de documento, perfis normativos e achados (Finding)
│   ├── detector.ts                            # Detecção textual LGPD/LAI/CEP-CONEP/Duplo-Cego + listas auxiliares
│   ├── office.ts                              # Leitura/exportação de documentos Office, CSV, HTML, TXT, RTF
│   ├── legacyOffice.ts                        # Inspeção de binários OLE2 legados (.doc/.xls/.ppt) e extração segura de .doc
│   ├── verification.ts                        # Gate de autoauditoria pré-exportação (bloqueante para vazamentos)
│   ├── findingNav.ts                          # Navegação sequencial por ocorrências
│   ├── scrollSync.ts                          # Sincronização de rolagem no modo espelhado
│   ├── scrollTarget.ts                        # Cálculo de alvo de foco na mesa de leitura
│   ├── samples.ts                             # Textos de exemplo internos
│   └── *.test.ts                              # 6 suítes de testes unitários (node:test)
│
├── utils/                                     # Motores dedicados do Protocolo Memória Viva + Exportadores
│   ├── legalRedactionCatalog.ts               # Catálogo normativo LGPD/LAI/ECA, etiquetas fixas e sanitização de nomes de arquivo
│   ├── wordCadastralRules.ts                  # Regras cadastrais de formulários individuais (CPF/RG/Banco/Endereço)
│   ├── ooxmlPackaging.ts                      # Empacotamento seguro OOXML/ZIP e limpeza de metadados/links
│   ├── memoriaVivaFileRouter.ts               # Roteador de extensões/MIME e parser de listas auxiliares de nomes
│   ├── memoriaVivaDocxRedactor.ts             # Motor XML nativo para .docx (preservando estrutura, estilos e tabelas)
│   ├── memoriaVivaXlsxRedactor.ts             # Motor XML/ZIP nativo para .xlsx (preservando fórmulas, abas e mesclagens)
│   ├── memoriaVivaPptxRedactor.ts             # Motor XML nativo para .pptx (slides + notas do apresentador)
│   ├── memoriaVivaOdfRedactor.ts              # Motor nativo OpenDocument (.odt, .ods, .odp)
│   ├── memoriaVivaCsvRedactor.ts              # Motor tabular .csv / .tsv com remoção de contatos e identidade discente
│   ├── memoriaVivaPdfRedactor.ts              # Motor .pdf com análise de camadas, caixas editáveis e rasterização seletiva irreversível
│   ├── memoriaVivaImageRedactor.ts            # Motor de imagens (.jpg/.jpeg/.png/.webp/.bmp): rotação 90°, OCR local e queima em Canvas
│   ├── memoriaVivaToPdfExporter.ts            # Exportador de cópias derivadas em PDF + Certidão Técnica (documentos e imagens)
│   ├── pdfPageNav.ts                          # Parsing e clamping seguro do salto direto por página em PDF
│   └── *.test.ts                              # 4 suítes de testes unitários (node:test)
│
└── components/                                # Interface editorial-arquivística
    ├── MemoriaVivaBrand.tsx                   # Marca institucional
    ├── HomeLauncher.tsx                       # Tela inicial, drag-and-drop e critérios normativos
    ├── AuditSidebar.tsx                       # Painel lateral de revisão de ocorrências e listas auxiliares
    ├── MirroredDocumentView.tsx               # Mesa de leitura em folha única ou modo espelhado sincronizado
    ├── ExportModal.tsx                        # Autoauditoria bloqueante e exportação de documentos Office/ODF/CSV + PDF
    ├── PdfRedactionWorkspace.tsx              # Visualizador/editor de PDF com salto direto de página e tarjas manuais
    ├── PdfExportModal.tsx                     # Queima seletiva irreversível de PDF + relatório JSON
    ├── ImageRedactionWorkspace.tsx            # Editor visual de imagens: rotação 90°, OCR local, 8 alças de redimensionamento e prévia
    ├── ImageExportModal.tsx                   # Exportação nativa de imagem (.jpg/.png), PDF + Certidão Técnica e JSON
    ├── NormsModal.tsx                         # Consulta rápida às normas LGPD/LAI/ECA/CEP-CONEP
    ├── GuideModal.tsx                         # Guia de uso para curadores
    └── CreditosTab.tsx                        # Ficha técnica, autoria e créditos institucionais
```

---

## 3. Formatos Suportados e Higienização de Metadados

| Categoria | Extensões | Motor / Tratamento | Remoção Integral de Metadados |
| :--- | :--- | :--- | :--- |
| **Microsoft Word** | `.docx`, `.doc`, `.rtf` | `memoriaVivaDocxRedactor.ts` (XML nativo); `.doc` OLE2 passa por `legacyOffice.ts` com inspeção de segurança e extração sanitizada opt-in para `.docx`/PDF | Limpeza de `docProps/core.xml` (`dc:title`, `dc:creator`, `cp:lastModifiedBy`, `dc:subject`, `cp:keywords`) e `docProps/app.xml` (`TitlesOfParts`, `Company`, `Manager`), além de remoção de destinos `mailto:` em relacionamentos |
| **Planilhas** | `.xlsx`, `.xls`, `.csv` (`.tsv`) | `memoriaVivaXlsxRedactor.ts` (XML/ZIP preservando fórmulas e estilos), `memoriaVivaCsvRedactor.ts`; `.xls` OLE2 bloqueado contra reconstrução destrutiva por `legacyOffice.ts` | Limpeza de `docProps/core.xml`, `docProps/app.xml`, comentários pessoais e alvos `mailto:` em `xl/worksheets/_rels/*.rels` |
| **Apresentações** | `.pptx` | `memoriaVivaPptxRedactor.ts` (slides + notas do apresentador) | Limpeza de `docProps/core.xml`, `docProps/app.xml` e hyperlinks pessoais |
| **OpenDocument (LibreOffice)** | `.odt`, `.ods`, `.odp` | `memoriaVivaOdfRedactor.ts` | Limpeza integral de `meta.xml` e links pessoais |
| **PDF** | `.pdf` | `memoriaVivaPdfRedactor.ts` + `PdfRedactionWorkspace.tsx` (rasterização seletiva irreversível apenas nas páginas tarjadas, mantendo as demais páginas vetoriais com `Ctrl+F`) | Zera `Title`, `Author`, `Subject`, `Keywords`, `Creator`, `Producer`, remove `XMP` e elimina objetos `/Annots` e links `mailto:` |
| **Imagens** | `.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp` | `memoriaVivaImageRedactor.ts` + `ImageRedactionWorkspace.tsx` (rotação 90° em resolução nativa, OCR local `tesseract.js` `por`, tarja opaca com legenda opcional ou pixelização irreversível) | Re-renderização total em `<canvas>` limpo em resolução nativa (`canvas.toBlob`), eliminando integralmente **EXIF, IPTC, XMP, coordenadas GPS, dados de câmera e miniaturas embutidas** |
| **Texto / Web** | `.txt`, `.md`, `.html` | `engine/office.ts` + `engine/detector.ts` | Remoção de metadados de cabeçalho na cópia derivada |

> Formatos de imagem sem suporte nativo de decodificação no navegador (ex.: `.heic`, `.tiff`, `.raw`, `.svg`, `.gif`) recebem aviso amigável orientando conversão prévia para `.jpg`/`.png`.

---

## 4. Catálogo Normativo Vigente (LGPD / LAI / ECA)

Definido de forma canônica em `src/utils/legalRedactionCatalog.ts` e `src/utils/memoriaVivaImageRedactor.ts`. Todas as etiquetas possuem comprimento padronizado por categoria para evitar vazamento por extensão (*length leakage*):

| Categoria | Etiqueta Padronizada | Base Legal | Aplicação |
| :--- | :--- | :--- | :--- |
| `DISCENTE_IDENTITY` | `[OCULTADO: LGPD Art. 5º II e Art. 11 II "c" — Identidade Discente]` | LGPD Arts. 5º II, 11 §1º e II "c"; LAI Art. 31 §1º I | Nomes completos e menções nominais de discentes, cursistas, bolsistas e candidatos (preservando docentes e coordenação pela função institucional pública) |
| `DISCENTE_INDIRECT_ID` | `[OCULTADO: LGPD Art. 7º IV e Art. 12 — Identificador Indireto]` | LGPD Arts. 7º IV e 12; LAI Art. 7º §2º | URLs pessoais de Lattes, ORCID, perfis acadêmicos e observações livres que permitam reidentificação indireta de discentes |
| `PRIVATE_CONTACT` | `[OCULTADO: LGPD Art. 6º III e LAI Art. 31 §1º I — Contato Privado]` | LGPD Art. 6º III; LAI Art. 31 §1º I | E-mails pessoais, telefones particulares, celulares e faxes (inclusive de docentes, preservando apenas contatos institucionais públicos explícitos) |
| `BULK_CONTACT_LIST` | `[LISTA OCULTADA: LGPD Art. 6º III e Art. 46 — Contatos em Massa]` | LGPD Arts. 6º III e 46 | Blocos/abas de listas de disparo em massa (`Cco`) |
| `SENSITIVE_DOCUMENT_ID` | `[OCULTADO: LAI Art. 31 §1º I e LGPD Art. 6º III — Dado Cadastral]` | LAI Art. 31 §1º I; LGPD Arts. 5º I–II e 6º III | CPF, RG/Identidade, NIS/PIS/PASEP, Matrícula/SIAPE/RA, CEP, endereço residencial, data de nascimento/expedição, dados bancários (Banco/Agência/Conta/PIX) e notas individuais |
| `SENSITIVE_PERSONAL_DATA` | `[OCULTADO: LGPD Art. 5º II e Art. 11 — Dado Pessoal Sensível]` | LGPD Arts. 5º II e 11; LAI Art. 31 §1º I | Autodeclaração de cor/raça, etnia, religião, filiação sindical/partidária e dados de saúde/CID em fichas cadastrais |
| `MINOR_PROTECTION` / `MINOR_IMAGE` | `[OCULTADO: LGPD Art. 14 e ECA Art. 17 — Proteção de Menor]` / `ECA Art. 17 / LGPD Art. 14 — Imagem/Identidade de Menor` | LGPD Art. 14; ECA (Lei nº 8.069/1990) Art. 17 | Proteção reforçada de imagem e identidade de crianças e adolescentes |
| `OPAQUE_PLAIN` (imagens) | Tarja opaca lisa (sem legenda interna) | LGPD Arts. 5º II, 6º III e 11 II "c"; LAI Art. 31 §1º I | Rostos pequenos, assinaturas manuscritas e selos em imagens |

### Perfis Operacionais
- **`PUBLICO_ANONIMIZADO` (`_publico_anonimizado`)**: Acesso público em repositório institucional (ex.: DSpace) — oculta contatos privados, dados cadastrais, nomes civis e links de discentes; preserva nomes e vínculos institucionais públicos de docentes/coordenação.
- **`INTERNO_SEM_CONTATOS` (`_tarjado_interno`)**: Uso interno controlado pela equipe autorizada — oculta contatos privados e listas em massa mantendo nomes sob sigilo interno (não publicar em acesso aberto).

---

## 5. Contrato Obrigatório da Certidão Técnica de Tarjamento e Anonimização

Toda cópia derivada em PDF gerada por `src/utils/memoriaVivaToPdfExporter.ts` (seja de documentos `.docx`/`.xlsx`/`.pptx`/`.csv`/`.odt`/`.ods`/`.odp` ou de imagens via `exportRedactedImageToPdf`) encerra obrigatoriamente com uma página A4 retrato de **Certidão Técnica de Tarjamento e Anonimização** contendo:

1. **Identificação sanitizada dos arquivos**: nome do documento de origem (com eventuais nomes civis discentes removidos em `PUBLICO_ANONIMIZADO`) e nome ASCII da cópia derivada PDF.
2. **Contagem exata de integridade**:
   - Em documentos: contagem real de etiquetas `[OCULTADO:` / `[LISTA OCULTADA:` gravadas no conteúdo, com paridade verificada entre o arquivo fonte tarjado e o PDF renderizado (sem truncamento silencioso).
   - Em imagens: dimensões nativas em pixels (e rotação aplicada, se houver), contagem total de áreas visualmente tarjadas discriminando **`OCR Local`** e **`Manual`**, e atestado explícito: `Metadados EXIF/IPTC/XMP/GPS removidos por re-renderização local`.
3. **Integridade criptográfica e carimbo temporal**: hash **SHA-256** do arquivo tarjado fonte e timestamp **UTC** em formato ISO 8601.
4. **Garantia de processamento local**: declaração de processamento 100% local no navegador (sem envio a servidores externos).
5. **Fundamentação jurídica**: referência expressa à LGPD, LAI e — quando aplicável — ECA Art. 17 e LGPD Art. 14.
6. **Higienização obrigatória dos metadados internos do PDF**:
   - `Title: ""`, `Subject: ""`, `Keywords: []`
   - `Author: "Autoria Ocultada"`
   - `Creator: "Programa Memória Viva — Cópia Derivada PDF"`
   - `Producer: "Programa Memória Viva (LGPD/LAI)"`

---

## 6. Lista de Regressões Proibidas (Casos Reais Auditados)

Nenhuma alteração futura pode quebrar qualquer um dos comportamentos abaixo, todos validados em documentos reais do acervo Memória Viva e protegidos por testes unitários automatizados:

1. **Paginação integral de células monolíticas em `.docx -> .pdf` (`MV-DOC-061`)**:
   - Células únicas com dezenas de milhares de caracteres (23k+ chars), quebras `<w:br/>`, tabelas aninhadas `<w:tbl>` dentro de `<w:tc>` e contêineres `<w:sdt>`, `<w:customXml>`, `<w:smartTag>`, `<w:ins>` ou `<w:txbxContent>` devem ser percorridas recursivamente (sem duplicar `<mc:Choice>` + `<mc:Fallback>`) e paginadas integralmente no PDF com paridade exata de etiquetas (ex.: 45/45 ou 60/60) — nunca truncadas.
2. **Nomes próprios contendo substring `ano` em listas numeradas de discentes (`MV-DOC-061`)**:
   - Na subseção `- 2 Discentes` (preservando intacta a subseção anterior `- 1 Docentes` e a posterior `- 3 Entidades`), a captura após `Nome:` exige separador explícito de rótulo (`[-–]` e `:`) com fronteira de palavra `\b`, jamais cortando nomes como *Cristiano*, *Juliano* ou *Luciano* no meio por casamento da substring `ano`.
3. **Cabeçalho individual discente em runs `<w:r>` fragmentados e sanitização de nome de arquivo/Certidão (`MV-DOC-062`)**:
   - Parágrafos iniciais com runs separados (`<w:r><w:t>:</w:t></w:r>` + `<w:r><w:t>[Nome da bolsista]</w:t></w:r>` ou nome isolado acima de `1- Curso:`) devem ser avaliados sobre o texto concatenado do `<w:p>`, tarjados como `Identidade Discente`, com limpeza de `docProps/core.xml` e `docProps/app.xml` (`TitlesOfParts`) e remoção do nome civil discente do nome do arquivo derivado e da Certidão Técnica.
4. **Preservação de códigos orçamentários SIAFI/LOA e repasses públicos federais (`MV-DOC-063`, `MV-DOC-073`, `MV-DOC-132`)**:
   - Valores sob `61 PROGRAMA DE TRABALHO`, `PTRES`, `AÇÃO`, `CÓD. UNID. GESTORA`, `CÓD. DA GESTÃO`, `NAT. DA DESPESA` (ex.: `1236213772C680001`, `12.362.1377.8751.001`) e contas públicas federais de repasse (Conta Única / `II. Dados do repasse de recursos`) **NUNCA** podem ser classificados como telefone ou dado bancário privado; telefones sem pontuação exigem fronteiras negativas alfanuméricas (`(?<![A-Za-z0-9])` / `(?![A-Za-z0-9])`).
5. **Zero falsos positivos em URLs bibliográficas, referências acadêmicas e contatos institucionais públicos (`MV-DOC-078`, `MV-DOC-127`, `MV-DOC-130`)**:
   - Identificadores numéricos dentro de URLs (`http://`, `https://`, `scielo.br`, `pid=S0101-546X...`, `lattes.cnpq.br`) não podem disparar CPF, telefone ou CEP.
   - Rótulos `Cor:` / `Raça:` / `Etnia:` em seções `REFERÊNCIAS` / `BIBLIOGRAFIA` ou títulos dissertativos não podem disparar dado pessoal sensível (restrito a fichas cadastrais / autodeclaração IBGE).
   - Endereços, telefones e e-mails institucionais genéricos de universidades públicas (UFMG, UEMG, UNESP, USP, PUC, FUNDEP, SME) e tabelas de `Instâncias de Aprovação` (`Câmara Departamental`, `CENEX`, `Órgão de Deliberação`) devem permanecer públicos, sem tarjar linhas de assinatura em branco (`___`, `---`).
6. **Imagens escaneadas com rotação pré-OCR, fronteira geométrica real e faixas verticais contínuas (`MV-DOC-145`)**:
   - Imagens escaneadas (`.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp`) devem permitir rotação de 90° em resolução nativa (com realinhamento proporcional das tarjas existentes) antes do OCR local (`tesseract.js`, `por`).
   - Em listas/tabelas escaneadas com cabeçalho válido, o detector estrutural determina a fronteira esquerda real de cada coluna pública/adjacente pelo percentil 15 do `x0` dos dados reais (e projeção opcional da divisória vertical escura no canvas `ImageData`), impedindo que cabeçalhos centrados (como `Orientador`) causem invasão das tarjas de `Aluno` sobre nomes de docentes.
   - Cada coluna sensível (`Nº de Matrícula`, `Aluno`/`Discente`/`Bolsista`, `CPF`, `RG`, `Telefone`, `E-mail`, `Assinatura`) emite **1 faixa vertical contínua** sem sobreposição (com folga mínima de `+2 px` abaixo do `y1` do cabeçalho e da linha horizontal imediatamente abaixo dele — preservando inclusive rótulos de 1 linha como `Aluno` —, tolerando inclinação de digitalização ~1,5° e cabeçalhos de 2 linhas, até a última linha de dados de qualquer coluna da tabela).
   - Quando o OCR falha completamente nas linhas finais próximas à borda inferior da página, `extendTableBottomUsingCanvasBorders` acompanha a continuidade das bordas/divisórias verticais da grade no canvas `ImageData` abaixo do `yBottom` do OCR até a borda horizontal inferior real da tabela (descartando a margem preta extrema da folha fora da tabela), garantindo 100% de cobertura sem invadir colunas públicas (`Orientador`, `Professor`, `Docente`, `Título do Trabalho`, `Data da Aprovação`, `Curso`, `Disciplina`).
7. **Folhas de continuação sem cabeçalho e deduplicação de OCR em cliques repetidos (`MV-DOC-146`)**:
   - Quando `detectScannedTableColumns` não encontrar linha de cabeçalho (`bestHeaderIdx < 0`), mas `detectVerticalEnrollmentColumns` identificar ≥ 3 matrículas universitárias (`19xx`/`20xx`) alinhadas verticalmente, o detector deve consolidar a coluna em **1 faixa vertical contínua** (`SENSITIVE_DOCUMENT_ID`) estendida até a moldura inferior real da tabela (`extendTableBottomUsingCanvasBorders`) e, ao detectar nomes próprios alinhados na coluna imediatamente à direita, emitir **1 faixa vertical contínua** (`DISCENTE_IDENTITY`) parando estritamente antes da divisória/margem esquerda da coluna seguinte (`Orientador`), registrando `Continuação de tabela sem cabeçalho (âncora de matrículas)` no `ocrReason`.
   - Ao reexecutar o OCR sobre a mesma imagem (`handleAddOcrImageBoxes` / `mergeOcrImageBoxes`), as caixas anteriores com `source === 'ocr'` devem ser substituídas (preservando integralmente todas as caixas `source === 'manual'`) e sobreposições com `IoU >= 0.5` deduplicadas, impedindo empilhamento duplicado e inflação da contagem na Certidão Técnica.
8. **Cabeçalhos e assinaturas de correspondências por e-mail em `.docx` (`MV-DOC-149`)**:
   - Em `findNominalSpansBeforeEmailAngle`, marcadores `<email@dominio` ou `<[OCULTADO: ... Contato Privado]` sem `>` final (no fim da linha ou antes de `,`/`;`, ex.: `Sílvia Miranda <[OCULTADO: ...]`) e nomes civis inteiramente em minúsculas antes de `<email>` (`carmen gonçalves <...>`, 2–5 tokens alfabéticos fora de stopwords/docentes) devem ser tarjados como `Identidade Discente`.
   - Caixas postais institucionais/acadêmicas entre aspas ou na cláusula imediatamente anterior a `<` (iniciadas por `Curso de`, `Programa`, `Projeto`, `Coordenação`, `Secretaria`, `Núcleo`, `Faculdade`, `Departamento`, `Pró-Reitoria`, `Comissão`, `Fórum`, `Seminário`, `Oficina`, `LASEB`, `UNIAFRO`, `Ações Afirmativas`, `Afirmação`, ex.: `"Curso de Aperfeiçoamento Ed. Relações Étnico-Raciais" <...>`) devem ser preservadas integralmente sem tarjamento parcial.
   - Em documentos de correspondência eletrônica (`De:` / `Para:` / `Enviadas:` / `Assunto:`) sob `PUBLICO_ANONIMIZADO`, o primeiro nome de remetente discente e assinaturas curtas nominais imediatamente após fórmulas de fechamento (`Um grande abraço!`, `Abraços`, `Atenciosamente`, `Att`, `Cordialmente`, `Saudações`, `Obrigada`, `Obrigado`, `Beijos`, `Bjs` — ex.: `Daisy`) devem ser ocultados como `Identidade Discente` (LGPD Art. 12), preservando sempre docentes (`preservedDocenteNames`), títulos docentes (`Prof.`, `Dr.`) e assinaturas institucionais.
9. **Imagens/desenhos embutidos e notas de rodapé nominais de discentes em `.xlsx` sem coluna `Nome` (`MV-DOC-166`)**:
   - No perfil `PUBLICO_ANONIMIZADO`, qualquer mídia ou desenho embutido em `.xlsx` (`xl/media/*`, `xl/drawings/*`, incluindo `xl/drawings/_rels/*`, como recortes escaneados de listas de discentes colados sobre colunas vazias) deve ser removido de forma OOXML-válida (limpando `<drawing>` / `<legacyDrawing>` / `<picture>` nas planilhas, relacionamentos correspondentes em `xl/worksheets/_rels/*.rels` e `<Override>` / `<Default>` órfãos em `[Content_Types].xml`), inserindo nota de rastreabilidade discreta na célula-âncora livre, registrando `EMBEDDED_MEDIA_STRIPPED` na auditoria e aplicando gate bloqueante (`EMBEDDED_MEDIA_LEAK`, `severity: 'error'`) em `auditRedactedXlsx` caso reste qualquer entrada em `xl/media/` ou `xl/drawings/`.
   - Em planilhas numéricas de notas/frequência sem coluna `Nome` (ex.: alunos numerados `1..40`), linhas-gatilho de observação/rodapé discente encerradas ou contendo `:` (ex.: `Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante a realização do curso:`) devem acionar o tarjamento de listas nominais (`redactNominalDiscenteListSegment`) tanto no trecho inline após `:` quanto nas linhas consecutivas imediatamente abaixo (`inDiscenteFootnoteList`), substituindo todos os nomes civis (2–6 tokens, partículas `da/de/do/das/dos/e` e sufixos como `Junior`/`Filho`/`Neto`, separados por `,`, `;`, ` e `, ` além de `, `/` ou quebra de linha) por `Identidade Discente`, preservando enunciados introdutórios, conectivos (`além de`), qualificadores entre parênteses (`(espanhol)`, `(inglês)`), notas/frequências numéricas e notas institucionais/docentes (`Coordenação: ...`), com contagem exata de etiquetas na Certidão Técnica.

---

## 7. Protocolo Obrigatório para Futuras Alterações

Antes e depois de qualquer modificação no repositório, todo contribuidor ou agente deve seguir rigorosamente as 3 etapas abaixo:

1. **Leitura prévia obrigatória**: ler este `SPEC.md` na íntegra, com atenção especial à Seção 6 (*Lista de Regressões Proibidas*).
2. **Plano cirúrgico explícito**: antes de editar código, listar exatamente quais arquivos serão modificados e confirmar quais motores permanecem intocados.
3. **Validação obrigatória ao final de toda mudança**:
   ```bash
   npm run lint
   npm test
   # ou em comando único:
   npm run check
   ```
   Nenhuma alteração pode ser considerada concluída se `npm run lint` (`tsc --noEmit`) ou qualquer teste da suíte `npm test` falhar.
