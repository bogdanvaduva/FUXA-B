export class ApiKey {
    id: string;
    name: string;
    key: string;
    description: string;
    created: string;
    expires: string;
    enabled: boolean;
    /** Gateway id this key is bound to (gateway connections only); empty: any gateway */
    gateway?: string;
}

export class ApiKeys {
    apiKeys: ApiKey[];
}