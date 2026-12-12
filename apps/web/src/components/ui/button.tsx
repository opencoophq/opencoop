import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  [
    // Inside the logged-in app (oc-app.css) the --oc-btn-* variables give the approved sizes
    // (36px, 30px small, 44px on phones) and weight; everywhere else the fallbacks apply.
    'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm [font-weight:var(--oc-btn-fw,500)] ring-offset-background',
    // Press feedback: transition exact properties, never `all`.
    'transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.97] disabled:active:scale-100 motion-reduce:active:scale-100',
    // On touch screens: a hit area of at least 44x44px, centred on the button, even when the
    // visible button is smaller. Not on mouse pointers, where it would overlap dense neighbours.
    "touch:after:absolute touch:after:left-1/2 touch:after:top-1/2 touch:after:h-full touch:after:min-h-11 touch:after:w-full touch:after:min-w-11 touch:after:-translate-x-1/2 touch:after:-translate-y-1/2 touch:after:content-['']",
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  ].join(' '),
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
        outline:
          'border border-input bg-background hover:bg-accent hover:text-accent-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-[var(--oc-btn-h,2.5rem)] px-4 py-2',
        sm: 'h-[var(--oc-btn-h-sm,2.25rem)] rounded-md px-3',
        lg: 'h-11 rounded-md px-8',
        icon: 'h-[var(--oc-btn-h,2.5rem)] w-[var(--oc-btn-h,2.5rem)]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        data-ui="button"
        data-variant={variant ?? 'default'}
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
