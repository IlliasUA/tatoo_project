import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class AdminCreate extends BaseCommand {
  static commandName = 'admin:create'
  static description = 'Create an administrator using interactive prompts (no public registration)'
  static options: CommandOptions = { startApp: true }

  async run() {
    const enteredEmail = await this.prompt.ask('E-mail administrateur')
    const email = enteredEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      this.logger.error('Adresse e-mail invalide.')
      this.exitCode = 1
      return
    }
    const enteredName = await this.prompt.ask('Nom affiché')
    const name = enteredName.trim()
    const password = await this.prompt.secure('Mot de passe (16 caractères minimum)')
    const confirmation = await this.prompt.secure('Confirmer le mot de passe')
    if (
      password.length < 16 ||
      password.length > 256 ||
      password !== confirmation ||
      name.length > 100
    ) {
      this.logger.error('Vérifiez le nom et les deux mots de passe (16 à 256 caractères).')
      this.exitCode = 1
      return
    }
    const { default: User } = await import('#models/user')
    const { default: db } = await import('@adonisjs/lucid/services/db')
    if (await User.findBy('email', email)) {
      this.logger.error('Un compte existe déjà. Aucun compte modifié.')
      this.exitCode = 1
      return
    }
    await db.transaction(async (trx) => {
      const user = new User()
      user.useTransaction(trx)
      user.merge({ email, fullName: name || null, password })
      await user.save()
      await trx.from('users').where('id', user.id).update({ is_admin: true })
    })
    this.logger.success('Administrateur créé. Le mot de passe ne sera pas affiché.')
  }
}
