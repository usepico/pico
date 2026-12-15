const npmName = /^(?:@[a-z0-9-][a-z0-9._-]*\/)?[a-z0-9-][a-z0-9._-]*$/;

export const isPackageName = (name: string) => name.length <= 214 && npmName.test(name);
