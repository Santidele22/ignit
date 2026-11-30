interface IgnitMarkProps {
	size?: number;
	class?: string;
}

/** Chispa y Lomo isotipo de Ignit para islas SolidJS. */
export function IgnitMark(props: IgnitMarkProps) {
	const size = () => props.size ?? 18;
	return (
		<svg
			width={size()}
			height={size()}
			viewBox="0 0 64 64"
			fill="none"
			xmlns="http://www.w3.org/2000/svg"
			class={props.class}
			aria-hidden="true"
		>
			<path
				d="M32 6C33.4 13.4 36.6 16.6 44 18C36.6 19.4 33.4 22.6 32 30C30.6 22.6 27.4 19.4 20 18C27.4 16.6 30.6 13.4 32 6Z"
				fill="currentColor"
			/>
			<path
				d="M12 31C19.5 31 26.2 33.5 30 37.8V56C25.8 52.2 19.4 50 12 50V31Z"
				fill="currentColor"
				fill-opacity="0.88"
			/>
			<path
				d="M52 31C44.5 31 37.8 33.5 34 37.8V56C38.2 52.2 44.6 50 52 50V31Z"
				fill="currentColor"
				fill-opacity="0.88"
			/>
		</svg>
	);
}
