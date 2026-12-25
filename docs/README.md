# Website

This website is built using [Docusaurus](https://docusaurus.io/), a modern static website generator.

## Installation

```bash
yarn
```

## Local Development

```bash
yarn start
```

This command starts a local development server and opens up a browser window. Most changes are reflected live without having to restart the server.

## Build

```bash
yarn build
```

This command generates static content into the `build` directory and can be served using any static contents hosting service.

## Search

The search box in the navbar uses [Pagefind](https://pagefind.app). The build
writes its index to `build/pagefind/` after Docusaurus finishes, and searching
happens in the reader's browser, so no search service is involved. The index
does not exist under the development server; to try search locally, run the
build and then `npm run serve`. `pagefind.yml` lists the page chrome that is
left out of the index, and the search box itself is `src/theme/SearchBar`.

## Deployment

Using SSH:

```bash
USE_SSH=true yarn deploy
```

Not using SSH:

```bash
GIT_USER=<Your GitHub username> yarn deploy
```

If you are using GitHub pages for hosting, this command is a convenient way to build the website and push to the `gh-pages` branch.
