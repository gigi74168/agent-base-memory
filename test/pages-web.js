// Pages web écrites pour les tests d'extraction, avec les balises qu'on trouve vraiment sur ce genre de sites :
// presse, documentation, forum, boutique, wiki, vieille page française en windows-1252, page de résultats.
const PHRASE = 'Les épargnants suivent cette annonce de près, car elle fixe la rémunération de millions de livrets. ';

// Presse sans <article>, avec les blocs habituels (partage, à lire aussi, abonnement, commentaires).
export const PRESSE = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<title>Livret A : le taux passe à 1,5 % | Le Quotidien</title><meta property="og:title" content="Livret A : le taux passe à 1,5 %">
<meta name="description" content="Le taux du Livret A baisse au 1er août."></head>
<body class="single has-sidebar"><div id="didomi-host" class="cookie-consent"><p>Nous et nos 812 partenaires stockons des informations sur votre terminal.</p><button>Accepter</button></div>
<header class="site-header"><div class="logo"><a href="/">Le Quotidien</a></div><nav class="main-nav"><ul><li><a href="/politique">Politique</a></li><li><a href="/eco">Économie</a></li></ul></nav></header>
<div class="layout"><div class="article__wrapper">
<div class="article__header"><p class="breadcrumb"><a href="/eco">Économie</a> &gt; <a href="/eco/epargne">Épargne</a></p><h1>Livret A : le taux passe à 1,5 %</h1>
<p class="article__meta">Par <a href="/auteur/jm">Jeanne Martin</a> - Publié le 16 juillet 2026 à 09h12, mis à jour le 17 juillet 2026 à 18h40</p></div>
<div class="article__content"><p class="chapo">Le ministère de l&#8217;Économie a confirmé mercredi la baisse du taux.</p>
<div class="social-share"><a href="https://facebook.example/share">Partager</a><a href="https://x.example/share">Tweeter</a></div>
<p>${PHRASE.repeat(3)}</p>
<h2>Combien rapporte 10 000 € ?</h2><p>Avec 10&nbsp;000&nbsp;&euro; placés, les intérêts passent de <strong>170&nbsp;&euro;</strong> à <strong>150&nbsp;&euro;</strong> par an.</p>
<div class="inline-related"><h3>À lire aussi</h3><ul><li><a href="/pel">PEL : faut-il encore en ouvrir un ?</a></li></ul></div>
<div class="newsletter-box"><p>Recevez chaque matin l&#8217;essentiel de l&#8217;épargne.</p></div>
<h2>Et le LEP ?</h2><p>Le LEP reste à 2,5&nbsp;%, sous conditions de revenus. <a href="/eco/lep-plafond">Voir les plafonds du LEP</a>.</p>
<div data-ad-slot="12" class="ad-container"><p>Publicité</p></div>
</div></div><div class="sidebar"><h3>Les plus lus</h3><ol><li><a href="/1">Canicule : la carte</a></li></ol></div></div>
<section id="comments" class="comments-area"><h2>12 commentaires</h2><p>Robert : encore une baisse, bravo !</p></section>
<footer class="site-footer"><p>Mentions légales - CGU</p></footer></body></html>`;

// Documentation (Docusaurus, Sphinx, MkDocs) : code coloré par des <span>, numéros de ligne, tableau, encadré, liens ¶.
export const DOC = `<!DOCTYPE html><html lang="en" data-theme="light"><head><title>Server options | Outil</title><meta name="docusaurus_version" content="current"></head>
<body><div id="__docusaurus"><nav class="navbar navbar--fixed-top"><a class="navbar__brand" href="/">Outil</a></nav><div class="main-wrapper">
<aside class="theme-doc-sidebar-container"><ul class="menu__list"><li><a href="/docs/intro">Intro</a></li><li><a href="/docs/install">Install</a></li></ul></aside>
<main class="docMainContainer"><div class="container"><div class="row"><div class="col docItemCol"><article>
<nav class="theme-doc-breadcrumbs breadcrumbs"><ul><li>Docs</li><li>Server</li></ul></nav>
<div class="theme-doc-markdown markdown"><header><h1>Server options</h1></header>
<p>Start the server with <code>outil serve</code>. The options below can also be set in the configuration file.</p>
<div class="theme-admonition theme-admonition-warning alert alert--warning"><div class="admonitionHeading">warning</div><div class="admonitionContent"><p>Never expose port 8080 without a password.</p></div></div>
<h2 class="anchor" id="example">Example<a href="#example" class="hash-link" aria-label="Direct link to Example">&#8203;</a></h2>
<div class="language-yaml codeBlockContainer"><div class="codeBlockTitle">config.yml</div><div class="codeBlockContent"><pre tabindex="0" class="prism-code language-yaml"><code class="codeBlockLines"><span class="token-line" style="color:#393A34"><span class="token key">server</span><span class="token punctuation">:</span><br></span><span class="token-line"><span class="token plain">  </span><span class="token key">port</span><span class="token punctuation">:</span><span class="token plain"> </span><span class="token number">8080</span><br></span><span class="token-line"><span class="token plain">  </span><span class="token key">cache</span><span class="token punctuation">:</span><span class="token plain"> </span><span class="token boolean">true</span><br></span></code></pre><div class="buttonGroup"><button type="button" aria-label="Copy code">Copy</button></div></div></div>
<h2 id="options">Options<a class="headerlink" href="#options">¶</a></h2>
<table><thead><tr><th>Option</th><th>Default</th><th>Description</th></tr></thead><tbody>
<tr><td><code>--port</code></td><td><code>8080</code></td><td>Port to listen on</td></tr><tr><td><code>--host</code></td><td></td><td>Address,<br>IPv4 or IPv6</td></tr>
<tr><td><code>--threads</code></td><td><code>-1</code></td><td><p>Number of threads.</p><p>Use <code>-1</code> for all cores.</p></td></tr></tbody></table>
<div class="highlight"><table class="highlighttable"><tr><td class="linenos"><div class="linenodiv"><pre><span></span>1
2</pre></div></td><td class="code"><div><pre><span></span><code><span class="kn">import</span> <span class="nn">outil</span>
<span class="n">outil</span><span class="o">.</span><span class="n">serve</span><span class="p">(</span><span class="n">port</span><span class="o">=</span><span class="mi">8080</span><span class="p">)</span></code></pre></div></td></tr></table></div>
<details><summary>Why -1?</summary><p>It asks the system for the core count.</p></details>
</div><footer class="theme-doc-footer"><a href="https://git.example/edit">Edit this page</a><span class="theme-last-updated">Last updated on <time datetime="2026-05-20T10:00:00.000Z">May 20, 2026</time></span></footer></article>
<nav class="pagination-nav"><a class="pagination-nav__link" href="/docs/next">Next: Clients</a></nav></div></div></div></main></div></div></body></html>`;

// Forum (façon Discourse / phpBB / Stack Exchange) : la question et les réponses sont tout l'intérêt de la page.
const post = (who, day, text, extra = '') => `<div class="topic-body crawler-post" itemprop="comment" itemscope itemtype="http://schema.org/Comment"><div class="crawler-post-meta"><span class="creator"><a href="/u/${who}"><span itemprop="name">${who}</span></a></span><span class="crawler-post-infos"><time itemprop="datePublished" datetime="${day}T10:00:00Z">${day}</time></span></div><div class="post comment" itemprop="text">${text}</div>${extra}</div>`;
export const FORUM = `<!DOCTYPE html><html lang="fr"><head><title>Le conteneur redémarre en boucle - Entraide - Forum NAS</title></head><body class="crawler">
<header><a href="/">Forum NAS</a></header><div id="main-outlet" class="wrap" role="main"><div id="topic-title"><h1><a href="/t/1">Le conteneur redémarre en boucle</a></h1></div>
${post('alice', '2026-02-03', '<p>Bonjour, mon conteneur redémarre toutes les 10 secondes depuis la mise à jour. Les logs disent :</p><pre><code class="lang-auto">EACCES: permission denied, open \'/data/config.json\'\nexit code 1</code></pre>')}
${post('bob', '2026-02-03', '<aside class="quote"><blockquote><p>EACCES: permission denied</p></blockquote></aside><p>C&#39;est un souci de droits : le dossier appartient à root.</p>')}
<div class="answer accepted-answer comments">${post('chloe', '2026-02-04', '<p>Résolu : <code>chown -R 1000:1000 /volume1/data</code> puis <code>PUID=1000</code> dans le compose.</p>', '<div class="post-menu-area"><button>J\'aime</button></div>')}</div>
<div class="suggested-topics related"><h3>Sujets similaires</h3><a href="/t/9">Autre souci de conteneur</a></div></div><footer class="container"><nav><a href="/">Accueil</a></nav></footer></body></html>`;

// Boutique : le prix est en morceaux, et complet dans les données JSON-LD ; caractéristiques en <dl>.
export const PRODUIT = `<!DOCTYPE html><html lang="fr"><head><title>Mini PC N305 16 Go - Boutique</title><meta property="og:title" content="Mini PC N305 16 Go"><meta property="product:price:amount" content="349.90">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList","itemListElement":[]},{"@type":"Product","name":"Mini PC N305 16 Go","brand":{"@type":"Brand","name":"Acme"},"sku":"N305-16","aggregateRating":{"@type":"AggregateRating","ratingValue":"4.6","reviewCount":"212"},"offers":{"@type":"Offer","price":"349.90","priceCurrency":"EUR","availability":"https://schema.org/InStock","priceValidUntil":"2026-12-31"}}]}</script></head>
<body><header class="header"><form action="/recherche"><input name="q"></form><a href="/panier">Panier (0)</a></header><main id="maincontent"><div class="product-info-main"><h1 class="page-title">Mini PC N305 16 Go</h1>
<div class="price-box"><span class="price"><span class="price__int">349</span><sup>€90</sup></span> <del class="old-price">399,90 €</del></div>
<form id="add-to-cart" method="post" class="product-form"><div class="swatch"><label>Mémoire</label><select><option>16 Go</option><option>32 Go</option></select></div><button type="submit">Ajouter au panier</button><p class="delivery">Livré chez toi sous 48 h</p></form>
<div class="description"><p>Un mini PC silencieux pour héberger tes services à la maison, avec deux ports 2,5 GbE.</p></div>
<h2>Caractéristiques</h2><dl class="specs"><dt>Processeur</dt><dd>Intel Core i3-N305</dd><dt>Consommation</dt><dd>9 W au repos</dd></dl></div>
<div class="related-products"><h2>Vous aimerez aussi</h2><ul><li><a href="/p/2">Boîtier NAS 4 baies</a> 199,00 €</li></ul></div></main><footer>Service client</footer></body></html>`;

// MediaWiki : fiche à droite, sommaire, liens [modifier], notes, références et bandeau.
export const WIKI = `<!DOCTYPE html><html class="client-nojs" lang="fr"><head><title>Annecy — Wikipédia</title></head><body class="mediawiki"><div class="mw-page-container"><header class="vector-header"><a href="/">Wikipédia</a></header>
<div class="vector-column-start"><nav class="mw-portlet"><ul><li><a href="/wiki/Accueil">Accueil</a></li></ul></nav></div>
<main id="content" class="mw-body"><header class="mw-body-header"><h1 id="firstHeading"><span class="mw-page-title-main">Annecy</span></h1><div class="vector-dropdown"><ul><li><a href="https://en.example/wiki/Annecy">English</a></li></ul></div></header>
<div id="bodyContent" class="vector-body"><div id="siteSub" class="noprint">Un article de Wikipédia, l'encyclopédie libre.</div><div id="mw-content-text" class="mw-body-content"><div class="mw-parser-output">
<table class="infobox"><caption>Annecy</caption><tbody><tr><th scope="row">Département</th><td><a href="/wiki/Haute-Savoie">Haute-Savoie</a></td></tr><tr><th scope="row">Population</th><td>131&#160;715&#160;hab. <small>(2022)</small></td></tr></tbody></table>
<p><b>Annecy</b> (<span class="API">[an.si]</span>) est une commune française, préfecture de la <a href="/wiki/Haute-Savoie">Haute-Savoie</a><sup id="cite_ref-1" class="reference"><a href="#cite_note-1"><span class="cite_crochet">[</span>1<span class="cite_crochet">]</span></a></sup>. Elle se trouve au bord du lac du même nom, à 35 km au sud de Genève, et compte parmi les villes les plus visitées des Alpes.</p>
<div id="toc" class="toc" role="navigation"><h2>Sommaire</h2><ul><li><a href="#Climat">1 Climat</a></li></ul></div>
<div class="mw-heading mw-heading2"><h2 id="Climat">Climat</h2><span class="mw-editsection"><span>[</span><a href="/w/edit">modifier</a><span>]</span></span></div><p>La température moyenne est de 11,2&#160;°C. Il tombe 1&#160;253&#160;mm par an.</p>
<table class="wikitable"><tbody><tr><th>Mois</th><th>Jan.</th><th>Juil.</th></tr><tr><th>Max (°C)</th><td>5,1</td><td>27,4</td></tr></tbody></table>
<h2>Notes et références</h2><div class="references-small reflist"><ol class="references"><li id="cite_note-1"><span class="reference-text">Insee, 2024.</span></li></ol></div>
<div class="navbox"><a href="/x">Communes de la Haute-Savoie</a></div></div></div></div></main><footer id="footer">La dernière modification de cette page a été faite le 4 mai 2026.</footer></div></body></html>`;

// Vieille page française : tableaux de mise en page, <font>, windows-1252 sans aucune déclaration.
export const VIEILLE = `<HTML><HEAD><TITLE>Horaires d'été du musée</TITLE></HEAD><BODY BGCOLOR="#FFFFFF">
<TABLE WIDTH="780" BORDER=0 CELLSPACING=0><TR><TD WIDTH=150 VALIGN=top><A HREF="index.htm">Accueil</A><BR><A HREF="plan.htm">Accès</A><BR><A HREF="tarifs.htm">Tarifs</A><BR><A HREF="contact.htm">Nous écrire</A></TD>
<TD VALIGN=top><CENTER><FONT SIZE=5><B>Horaires d\x92été du musée</B></FONT></CENTER><P><FONT FACE="Arial">Le musée est ouvert tous les jours, sauf le mardi, de 10 h à 18 h. La dernière entrée se fait à 17 h 15.<BR>Entrée : 6 \x80, réduit 4 \x80. Gratuit le premier dimanche du mois et pour les moins de 18 ans.<P>Le café du musée reste fermé jusqu\x92à la fin des travaux, prévue à l\x92automne.</FONT>
<TABLE BORDER=1><TR><TH>Mois</TH><TH>Fermeture</TH></TR><TR><TD>Juillet</TD><TD>18 h</TD></TR><TR><TD>Août</TD><TD>19 h</TD></TR></TABLE></TD></TR></TABLE>
<FONT SIZE=1>Dernière mise à jour : 02/06/2026</FONT></BODY></HTML>`;
// les octets tels que le serveur les envoie
export const vieilleOctets = () => Buffer.from(VIEILLE, 'latin1');
