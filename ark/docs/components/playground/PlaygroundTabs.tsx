"use client"

import { hasDomain, type dict } from "@ark/util"
import { cx } from "class-variance-authority"
import React, { Children, isValidElement, useMemo, useState } from "react"

interface TabProps {
	value: string
	children: React.ReactNode
}

export const Tab = (_: TabProps) => null

interface TabsProps {
	items: string[]
	children: React.ReactNode
	defaultTab?: string
	className?: string
	style?: React.CSSProperties
	tabListClassName?: string
	tabButtonClassName?: string
	activeTabButtonClassName?: string
	tabContentClassName?: string
}

export const Tabs = ({
	items,
	children,
	defaultTab,
	className,
	style,
	tabListClassName,
	tabButtonClassName,
	activeTabButtonClassName,
	tabContentClassName
}: TabsProps) => {
	const validChildren = useMemo(
		() =>
			Children.toArray(children).filter(
				(child): child is React.ReactElement<TabProps> =>
					isValidElement(child) &&
					hasDomain(child.props, "object") &&
					typeof (child.props as dict).value === "string"
			),
		[children]
	)

	const initialTab =
		defaultTab && items.includes(defaultTab) ? defaultTab : items[0]
	const [activeTab, setActiveTab] = useState<string>(initialTab)

	const activeTabContent = useMemo(() => {
		const activeChild = validChildren.find(
			child => child.props.value === activeTab
		)
		return activeChild ? activeChild.props.children : null
	}, [activeTab, validChildren])

	return (
		<div className={cx("pg-tabs", className)} style={style}>
			<div className={cx("pg-tablist", tabListClassName)} role="tablist">
				{items.map(value => {
					const isActive = activeTab === value
					return (
						<button
							key={value}
							type="button"
							role="tab"
							aria-selected={isActive}
							aria-controls={`tabpanel-${value}`}
							id={`tab-${value}`}
							onClick={() => setActiveTab(value)}
							className={cx(
								"pg-tab",
								tabButtonClassName,
								isActive && activeTabButtonClassName
							)}
						>
							{value}
						</button>
					)
				})}
			</div>
			<div
				role="tabpanel"
				id={`tabpanel-${activeTab}`}
				aria-labelledby={`tab-${activeTab}`}
				tabIndex={0}
				className={cx("pg-tabpanel", tabContentClassName)}
			>
				{activeTabContent}
			</div>
		</div>
	)
}
