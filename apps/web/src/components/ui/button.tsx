import { cva } from 'class-variance-authority'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { ButtonHTMLAttributes } from 'react'

const buttonVariants = cva('button inline-flex items-center justify-center whitespace-nowrap', {
  variants: {
    variant: { default: '', primary: 'primary', icon: 'icon-button' },
  },
  defaultVariants: { variant: 'default' },
})

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'icon'
}

export function Button({ className, variant, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={twMerge(clsx(buttonVariants({ variant }), className))} {...props} />
}
