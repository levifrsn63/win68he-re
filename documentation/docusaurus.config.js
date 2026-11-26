const configurator = process.env.CONFIGURATOR_URL ??
  "https://mirage68.vercel.app";
const repository = process.env.DOCS_REPOSITORY ?? "https://github.com/levifrsn63/win68he-re";

/** @type {import("@docusaurus/types").Config} */
export default {
  title: "Mirage 68",
  tagline: "Firmware and configurator documentation",
  url: new URL(configurator).origin,
  baseUrl: "/documentation/",
  trailingSlash: true,
  onBrokenLinks: "throw",
  markdown: { format: "detect", hooks: { onBrokenMarkdownLinks: "throw" } },
  presets: [
    ["classic", {
      docs: {
        path: "../docs",
        routeBasePath: "/",
        sidebarPath: "./sidebars.js",
        editUrl: ({ docPath }) => repository + "/edit/main/docs/" + docPath,
      },
      blog: false,
      theme: { customCss: "./src/css/custom.css" },
    }],
  ],
  themes: [
    ["@easyops-cn/docusaurus-search-local", {
      hashed: true,
      indexBlog: false,
      indexPages: false,
      docsRouteBasePath: "/",
      docsDir: "../docs",
    }],
  ],
  themeConfig: {
    colorMode: { respectPrefersColorScheme: true },
    navbar: {
      title: "Mirage 68 Docs",
      items: [
        { type: "docSidebar", sidebarId: "guide", label: "Guides", position: "left" },
        { href: configurator, label: "Configurator", position: "left" },
        { href: repository + "/releases", label: "Releases", position: "right" },
        { href: repository, label: "GitHub", position: "right" },
      ],
    },
  },
};
