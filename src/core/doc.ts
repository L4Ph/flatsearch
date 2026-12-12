/** One page of the site, as both the builder and the reader see it. */
export interface Doc {
  url: string;
  title: string;
  lang: string;
  text: string;
}
