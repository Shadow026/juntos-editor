import { auth } from '@/app/api/auth/[...nextauth]/route'

export const getSession = () => auth()
