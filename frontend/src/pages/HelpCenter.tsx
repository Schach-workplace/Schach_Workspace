// The help center. The articles are in shared/help, the same as in the app. The address keeps the place:
// #/help?topic=chat, #/help?article=plan-a-meeting, or #/help?page=calendar for the help of one page.
import { useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight, Search } from 'lucide-react';
import {
  HELP_TOPICS,
  helpArticle,
  helpForPage,
  helpInTopic,
  helpTopic,
  relatedHelp,
  searchHelp,
  stepParts,
  type HelpArticle,
  type HelpWay,
} from '../../../shared/help';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState } from '../components/UI';
import type { View } from '../types';
import '../styles/help.css';

const watch = (changed: () => void) => {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
};
const place = () => window.location.hash;
const linkTo = (kind: 'topic' | 'article', id: string) => `#/help?${kind}=${encodeURIComponent(id)}`;

export type HelpCenterProps = {
  /** The pages of this person, with their names in the menu. */
  pages: readonly { id: View; label: string }[];
  onOpen: (page: View) => void;
};

export default function HelpCenter({ pages, onOpen }: HelpCenterProps) {
  const hash = useSyncExternalStore(watch, place);
  const asked = new URLSearchParams(hash.split('?')[1] ?? '');
  const [query, setQuery] = useState('');
  const words = useDeferredValue(query.trim());
  const [searchedAt, setSearchedAt] = useState(hash);
  // A link inside the results leaves the search
  if (searchedAt !== hash) {
    setSearchedAt(hash);
    setQuery('');
  }
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    heading.current?.focus();
  }, [hash]);

  const article = helpArticle(asked.get('article') ?? '');
  const topic = helpTopic(asked.get('topic') ?? '');
  const page = pages.find(({ id }) => id === asked.get('page'));
  const found = words ? searchHelp(words, 'web') : [];

  let content: ReactNode;
  if (words)
    content = found.length ? (
      <>
        <h2 aria-live="polite">{found.length === 1 ? '1 answer' : `${found.length} answers`}</h2>
        <Articles articles={found} withTopic />
      </>
    ) : (
      <EmptyState
        icon={<Search size={24} />}
        title="No answer found"
        description="Try another word, or clear the search and choose a topic."
      />
    );
  else if (article)
    content = (
      <Article
        article={article}
        heading={heading}
        openLabel={pages.find(({ id }) => id === article.web?.open)?.label}
        onOpen={() => onOpen(article.web!.open as View)}
      />
    );
  else if (topic || page) {
    const list = topic ? helpInTopic(topic.id, 'web') : helpForPage(page!.id, 'web');
    content = (
      <>
        <a className="help-back" href="#/help">
          <ArrowLeft size={16} aria-hidden="true" /> All topics
        </a>
        <h2 ref={heading} tabIndex={-1}>
          {topic?.title ?? `Help for ${page!.label}`}
        </h2>
        {topic && <p className="help-summary">{topic.detail}</p>}
        <Articles articles={list} />
      </>
    );
  } else
    content = (
      <>
        <h2 ref={heading} tabIndex={-1}>
          Topics
        </h2>
        <ul className="help-topics">
          {HELP_TOPICS.map(({ id, title, detail }) => (
            <li key={id}>
              <a href={linkTo('topic', id)}>
                <strong>{title}</strong>
                <span>{detail}</span>
              </a>
            </li>
          ))}
        </ul>
      </>
    );

  return (
    <section className="help-center" aria-label="Help center">
      <label className="help-search">
        <Search size={18} aria-hidden="true" />
        <Input
          type="search"
          aria-label="Search the help"
          placeholder="What do you want to do?"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {content}
    </section>
  );
}

function Articles({ articles, withTopic = false }: { articles: readonly HelpArticle[]; withTopic?: boolean }) {
  return (
    <ul className="help-list">
      {articles.map((one) => (
        <li key={one.id}>
          <a href={linkTo('article', one.id)}>
            <span>
              <strong>{one.title}</strong>
              <small>
                {[withTopic && helpTopic(one.topic)?.title, one.web ? '' : 'In the app'].filter(Boolean).join(' · ') ||
                  one.summary}
              </small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

type ArticleProps = {
  article: HelpArticle;
  heading: React.RefObject<HTMLHeadingElement | null>;
  openLabel?: string; // the name of the page that explains itself, when this person has it
  onOpen: () => void;
};

function Article({ article, heading, openLabel, onOpen }: ArticleProps) {
  const { web, app, who, tips, problems } = article;
  const related = relatedHelp(article);
  return (
    <article>
      <a className="help-back" href={linkTo('topic', article.topic)}>
        <ArrowLeft size={16} aria-hidden="true" /> {helpTopic(article.topic)?.title}
      </a>
      <h2 ref={heading} tabIndex={-1}>
        {article.title}
      </h2>
      <p className="help-summary">{article.summary}</p>
      {who && (
        <p className="help-who">
          <strong>Who can do this:</strong> {who}
        </p>
      )}
      <div className="help-ways">
        {web ? (
          <Way title="On the website" way={web}>
            {openLabel && (
              <Button type="button" className="button button-primary" onClick={onOpen}>
                Open {openLabel} <ArrowRight size={16} aria-hidden="true" />
              </Button>
            )}
          </Way>
        ) : (
          <p className="help-only">You do this in the app on your phone, not on the website.</p>
        )}
        {app ? (
          <Way title="In the app" way={app} />
        ) : (
          <p className="help-only">You do this on the website, not in the app.</p>
        )}
      </div>
      {!!tips?.length && (
        <>
          <h3>Good to know</h3>
          <ul className="help-tips">
            {tips.map((tip) => (
              <li key={tip}>
                <Words of={tip} />
              </li>
            ))}
          </ul>
        </>
      )}
      {!!problems?.length && (
        <>
          <h3>If it does not work</h3>
          <dl className="help-problems">
            {problems.map(({ problem, answer }) => (
              <div key={problem}>
                <dt>
                  <Words of={problem} />
                </dt>
                <dd>
                  <Words of={answer} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {!!related.length && (
        <>
          <h3>See also</h3>
          <Articles articles={related} />
        </>
      )}
    </article>
  );
}

function Way({ title, way, children }: { title: string; way: HelpWay; children?: ReactNode }) {
  return (
    <section className="help-way" aria-label={title}>
      <h3>{title}</h3>
      <p className="help-where">{way.where.join(' › ')}</p>
      <ol>
        {way.steps.map((step) => (
          <li key={step}>
            <Words of={step} />
          </li>
        ))}
      </ol>
      {children}
    </section>
  );
}

/** The names of controls are bold, so that the eye finds them. */
function Words({ of }: { of: string }) {
  return stepParts(of).map(({ text, control }, at) => (control ? <strong key={at}>{text}</strong> : text));
}
