import type { DefaultSession } from 'next-auth';

declare module 'next-auth' {
    interface Session {
        whatsappPilotEnabled?: boolean;
        user?: DefaultSession['user'] & {
            id?: string;
        };
    }
}
