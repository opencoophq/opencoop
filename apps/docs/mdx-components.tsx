import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import type { MDXComponents } from 'mdx/types';
import { createCallouts } from '@/components/mdx/callouts';
import { Screenshot } from '@/components/mdx/screenshot';

/**
 * The components every docs page can use: the fumadocs defaults, Steps/Step,
 * Note/Tip/Important/Warning (titles in the page language) and Screenshot.
 */
export function getMDXComponents(lang = 'en', components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    Steps,
    Step,
    ...createCallouts(lang),
    Screenshot,
    ...components,
  };
}

export function useMDXComponents(components?: MDXComponents): MDXComponents {
  return getMDXComponents('en', components);
}
